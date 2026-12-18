"""An extractive minutes document. JSON preview and Word export read the same saved evidence."""

import re
from io import BytesIO
from uuid import UUID
from xml.etree import ElementTree as ET
from zipfile import ZIP_DEFLATED, ZipFile

from fastapi import APIRouter, HTTPException, Response
from sqlalchemy import select

from .auth import DB, Owner
from .meetings.models import Meeting
from .models import Recording, Task, TranscriptSegment
from .models_v2 import Insight

router = APIRouter()
HEADINGS = {
    "summary": "Коротко о встрече",
    "decisions": "Решения и договорённости",
    "tasks": "Поручения",
    "deadlines": "Сроки",
    "questions": "Открытые вопросы",
}
GROUP = {
    "summary": "summary",
    "decision": "decisions",
    "agreement": "decisions",
    "deadline": "deadlines",
    "open_question": "questions",
}
STATUS = {
    "suggested": "Предложено",
    "accepted": "Подтверждено",
    "dismissed": "Отклонено",
    "done": "Выполнено",
}
NOTE = "Черновик по расшифровке. Сверьте формулировки с записью перед рассылкой."


def draft(session, user, recording_id):
    status = session.scalar(
        select(Recording.status).where(Recording.id == recording_id, Recording.user_id == user)
    )
    if status is None:
        raise HTTPException(404, "not_found")
    if status != "ready":
        raise HTTPException(409, "recording_not_ready")
    workspace = session.get(Meeting, recording_id)
    if workspace and workspace.protocol.get("status") == "deleted":
        raise HTTPException(404, "protocol_deleted")
    sections = {key: [] for key in HEADINGS}
    seen, truncated = set(), set()

    def add(key, text, seg, state=None):
        identity = (key, state, " ".join(text.casefold().split()))
        if identity in seen:
            return
        if len(sections[key]) >= (4 if key == "summary" else 80):
            truncated.add(key)
            return
        seen.add(identity)
        sections[key].append(
            {
                "text": text,
                "start": seg.start,
                "end": seg.end,
                "quote": seg.text,
                "segment_id": seg.id,
                "status": STATUS.get(state),
            }
        )

    def rows(model):
        return (
            select(model, TranscriptSegment)
            .join(TranscriptSegment, model.segment_id == TranscriptSegment.id)
            .where(
                model.user_id == user,
                TranscriptSegment.user_id == user,
                TranscriptSegment.recording_id == recording_id,
            )
            .order_by(TranscriptSegment.position, model.id)
            .execution_options(yield_per=128)
        )

    for obs, seg in session.execute(rows(Insight).where(Insight.kind.in_(GROUP))):
        add(GROUP[obs.kind], obs.value, seg)
    for task, seg in session.execute(rows(Task)):
        add("tasks", task.description, seg, task.status)
    return {
        "title": "Протокол встречи",
        "note": NOTE,
        "sections": [
            {"id": k, "title": title, "items": sections[k], "limited": k in truncated}
            for k, title in HEADINGS.items()
        ],
    }


def word_bytes(doc, style="classic"):
    ns = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
    rel_ns = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
    ET.register_namespace("w", ns)

    def el(parent, tag, **attrs):
        return ET.SubElement(parent, f"{{{ns}}}{tag}", {f"{{{ns}}}{k}": v for k, v in attrs.items()})

    root = ET.Element(f"{{{ns}}}document")
    body = el(root, "body")
    links = ET.Element("Relationships", xmlns="http://schemas.openxmlformats.org/package/2006/relationships")

    compact = style == "compact"

    def paragraph(
        text,
        size="22",
        bold=False,
        color="242424",
        keep_next=False,
        band=False,
        url=None,
        parent=body,
        rule=False,
    ):
        p = el(parent, "p")
        props = el(p, "pPr")
        if keep_next:
            el(props, "keepNext")
        if rule:
            el(el(props, "pBdr"), "bottom", val="single", sz="6", space="6", color="252525")
        if band:
            el(props, "shd", val="clear", fill="242424" if band == "dark" else "F1F1F1")
        el(props, "spacing", after="70" if compact else "140")
        if band:
            el(props, "ind", left="180", right="180")
        if url:
            rel_id = f"rId{len(links) + 1}"
            ET.SubElement(
                links,
                "Relationship",
                Id=rel_id,
                Type=rel_ns + "/hyperlink",
                Target=url,
                TargetMode="External",
            )
            anchor = ET.SubElement(p, f"{{{ns}}}hyperlink", {f"{{{rel_ns}}}id": rel_id})
        else:
            anchor = p
        r = el(anchor, "r")
        style = el(r, "rPr")
        el(style, "rFonts", ascii="Calibri", hAnsi="Calibri", cs="Calibri")
        if bold:
            el(style, "b")
        el(style, "color", val=color)
        el(style, "sz", val=size)
        if url:
            el(style, "u", val="single")
        el(r, "t").text = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]", "", text)

    def table(headers, rows, widths):
        tbl = el(body, "tbl")
        props = el(tbl, "tblPr")
        el(props, "tblW", type="pct", w="5000")
        if headers:
            borders = el(props, "tblBorders")
            for edge in ("top", "left", "bottom", "right", "insideH", "insideV"):
                el(borders, edge, val="single", sz="4", color="DDDDDD")
        grid = el(tbl, "tblGrid")
        for width in widths:
            el(grid, "gridCol", w=width)
        values = ([headers] if headers else []) + rows
        for index, row in enumerate(values):
            tr = el(tbl, "tr")
            head = bool(headers) and index == 0
            if head:
                el(el(tr, "trPr"), "tblHeader")
            for i, cell in enumerate(row):
                tc = el(tr, "tc")
                cell_props = el(tc, "tcPr")
                el(cell_props, "tcW", w=widths[i], type="dxa")
                if head:
                    el(cell_props, "shd", val="clear", fill="242424")
                for line in cell.splitlines() or [""]:
                    paragraph(line, "19", bold=head, color="FFFFFF" if head else "242424", parent=tc)

    if doc.get("label"):
        paragraph(doc["label"], "21", True, keep_next=True, rule=True)
    paragraph(doc["title"], "28" if compact else "40", True, keep_next=True)
    paragraph(doc["note"], "19", color="515A64")
    if doc.get("facts"):
        table([], doc["facts"], ["4700", "4700"])
    for section in doc["sections"]:
        if not section["items"] and not section.get("rows"):
            continue
        paragraph(section["title"], "23" if compact else "27", True, keep_next=True)
        if section.get("highlight"):
            paragraph(
                section.get("highlight_label", "Коротко о встрече"), "18", True, keep_next=True, band=True
            )
            paragraph(section["highlight"], "22", True, band=True)
        if section.get("rows"):
            table(section["headers"], section["rows"], ["5100", "2700", "1600"])
        for item in section["items"]:
            url = item.get("url")
            paragraph(
                (item["status"] + ": " if item["status"] else "") + item["text"],
                "18" if url else "22",
                color="555555" if url else "242424",
                url=url,
            )
        if section["limited"]:
            paragraph("Приведена выборка; полный текст — в расшифровке.", "18")
    if doc.get("closing"):
        paragraph(doc["closing"], "18", color="555555", rule=True)
    sect = el(body, "sectPr")
    el(sect, "pgSz", w="11906", h="16838")
    margin = "850" if compact else "1134"
    el(sect, "pgMar", top=margin, right=margin, bottom=margin, left=margin)
    data = BytesIO()
    with ZipFile(data, "w", ZIP_DEFLATED) as z:
        z.writestr(
            "[Content_Types].xml",
            '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
            '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
        )
        z.writestr(
            "_rels/.rels",
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
        )
        z.writestr("word/document.xml", ET.tostring(root, encoding="utf-8", xml_declaration=True))
        if len(links):
            z.writestr(
                "word/_rels/document.xml.rels", ET.tostring(links, encoding="utf-8", xml_declaration=True)
            )
    return data.getvalue()


@router.get("/conversations/{recording_id}/minutes")
def minutes_preview(recording_id: UUID, user: Owner, session: DB):
    return draft(session, user, recording_id)


@router.get("/conversations/{recording_id}/minutes.docx")
def minutes_export(recording_id: UUID, user: Owner, session: DB):
    return Response(
        word_bytes(draft(session, user, recording_id)),
        media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        headers={
            "Content-Disposition": f'attachment; filename="protocol-{recording_id}.docx"',
            "Cache-Control": "no-store",
        },
    )
