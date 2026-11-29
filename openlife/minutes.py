"""An extractive minutes document. JSON preview and Word export read the same saved evidence."""

import re
from io import BytesIO
from uuid import UUID
from xml.etree import ElementTree as ET
from zipfile import ZIP_DEFLATED, ZipFile

from fastapi import APIRouter, HTTPException, Response
from sqlalchemy import select

from .auth import DB, Owner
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


def word_bytes(doc):
    ns = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
    ET.register_namespace("w", ns)

    def el(parent, tag, **attrs):
        return ET.SubElement(parent, f"{{{ns}}}{tag}", {f"{{{ns}}}{k}": v for k, v in attrs.items()})

    root = ET.Element(f"{{{ns}}}document")
    body = el(root, "body")

    def paragraph(text, size="22", bold=False):
        p = el(body, "p")
        el(el(p, "pPr"), "spacing", after="110")
        r = el(p, "r")
        style = el(r, "rPr")
        if bold:
            el(style, "b")
        el(style, "sz", val=size)
        el(r, "t").text = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]", "", text)

    paragraph(doc["title"], "36", True)
    paragraph(doc["note"])
    for section in doc["sections"]:
        if not section["items"]:
            continue
        paragraph(section["title"], "28", True)
        for item in section["items"]:
            paragraph((item["status"] + ": " if item["status"] else "") + item["text"])
        if section["limited"]:
            paragraph("Приведена выборка; полный текст — в расшифровке.", "18")
    sect = el(body, "sectPr")
    el(sect, "pgSz", w="11906", h="16838")
    el(sect, "pgMar", top="1134", right="1134", bottom="1134", left="1134")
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
