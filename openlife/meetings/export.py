"""Office Open XML files with data-only cells; no macros, formulas or remote assets."""

import csv
import io
import json
import os
import re
from datetime import datetime
from urllib.parse import urlsplit
from xml.etree import ElementTree as E
from zipfile import ZIP_DEFLATED, ZipFile

from ..minutes import word_bytes
from .domain import protocol_action_rows


def stamp(seconds, separator=","):
    ms = max(0, round(seconds * 1000))
    h, r = divmod(ms, 3600000)
    m, r = divmod(r, 60000)
    s, r = divmod(r, 1000)
    return f"{h:02}:{m:02}:{s:02}{separator}{r:03}"


def link(rid, start):
    base = os.environ.get("OPENLIFE_PUBLIC_URL", "http://localhost:8080").rstrip("/")
    if urlsplit(base).scheme not in ("https", "http"):
        raise ValueError("invalid meetings URL")
    return f"{base}/app/conversations/{rid}?tab=transcript&t={start:.3f}"


LABEL = {
    "suggested": "Предложено",
    "accepted": "Подтверждено",
    "in_progress": "В работе",
    "done": "Выполнено",
    "dismissed": "Отклонено",
    "cancelled": "Отменено",
}


def task_table(tasks, rid):
    return [["Поручение", "Ответственный", "Соисполнители", "Срок", "Статус", "Приоритет", "Источник"]] + [
        [
            t["text"] + (f" · Озвучил(а): {t['author']}" if t.get("author") else ""),
            t["assignee"] or "Не назначен",
            ", ".join(t.get("coassignees", [])),
            t["deadline"] or "Не определён",
            LABEL.get(t["status"], t["status"]),
            t["priority"],
            link(rid, t["start"]) if t.get("start") is not None else "",
        ]
        for t in tasks
    ]


def clean(text):
    return re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]", "", str(text))


def docx(title, protocol, rid, style="classic", *, participants=(), meta=None):
    fields = protocol["fields"]
    tasks = protocol_action_rows(protocol, participants)
    meta = meta or {}

    def lines(name):
        return [s.strip() for s in fields.get(name, "").splitlines() if s.strip()]

    def item(text, url=None):
        return {"text": clean(text), "status": None, "url": url}

    def sources(name):
        starts = dict.fromkeys(ref["start"] for ref in protocol.get("refs", {}).get(name, []))
        return [item("Источник · " + stamp(start).split(",")[0], link(rid, start)) for start in starts]

    def section(heading, items, **extra):
        return {"title": heading, "items": items, "limited": False, **extra}

    roster = [(p["first"] + " " + p["last"]).strip() for p in participants]
    people = lines("Участники") or roster
    if people == roster:
        people = [
            " · ".join(filter(None, (name, p.get("position"), p.get("role"))))
            for name, p in zip(roster, participants, strict=True)
        ]
    summary, decisions, questions = map(lines, ("Краткое содержание", "Решения", "Открытые вопросы"))
    summary_refs = protocol.get("refs", {}).get("Краткое содержание", [])
    excerpts = any(ref.get("origin") != "summary" for ref in summary_refs)
    task_rows = [
        [
            clean(
                "\n".join(
                    filter(
                        None,
                        (
                            t["text"],
                            f"Озвучил(а): {t['author']}" if t.get("author") else "",
                            " · ".join(
                                filter(
                                    None,
                                    (
                                        LABEL.get(t["status"], t["status"]),
                                        f"Приоритет: {t['priority']}" if t["priority"] != "normal" else "",
                                    ),
                                )
                            ),
                        ),
                    )
                )
            ),
            clean("\n".join((t["assignee"] or "Не назначен", *t.get("coassignees", [])))),
            clean(t["deadline"] or "Не указан"),
        ]
        for t in tasks
    ]
    sections = [
        section("01 / Участники", [item(text) for text in people or ["Участники не указаны."]]),
        section(
            "02 / Краткое содержание",
            [
                *([] if summary else [item("Краткое описание ещё не сформировано.")]),
                *sources("Краткое содержание"),
                item(
                    f"Решения: {len(decisions):02}    Поручения: {len(tasks):02}"
                    f"    Открытые вопросы: {len(questions):02}"
                ),
            ],
            highlight=clean("\n".join(summary)) if summary else None,
            highlight_label="Ключевые реплики" if excerpts else "Коротко о встрече",
        ),
        section(
            "03 / Принятые решения",
            [
                *[
                    item(f"{i:02}  {text}" if decisions else text)
                    for i, text in enumerate(decisions or ["Решения не зафиксированы."], 1)
                ],
                *sources("Решения"),
            ],
        ),
        section(
            "04 / Поручения и ответственные",
            [
                *([] if tasks else [item("Поручения не зафиксированы.")]),
                *(
                    sources("Поручения")
                    or [
                        item("Источник · " + stamp(t["start"]).split(",")[0], link(rid, t["start"]))
                        for t in tasks
                        if t.get("start") is not None
                    ]
                ),
            ],
            headers=["Поручение", "Ответственный", "Срок"],
            rows=task_rows,
        ),
        section(
            "05 / Открытые вопросы",
            [
                *[item(text) for text in questions or ["Открытые вопросы не зафиксированы."]],
                *sources("Открытые вопросы"),
            ],
        ),
    ]
    standard_keys = ["Участники", "Краткое содержание", "Решения", "Поручения", "Открытые вопросы"]
    sections = [block for key, block in zip(standard_keys, sections, strict=True) if key in fields]
    presented = {
        "Номер протокола",
        "Дата и время",
        "Участники",
        "Краткое содержание",
        "Решения",
        "Поручения",
        "Открытые вопросы",
    }
    sections.extend(
        section(clean(k), [*[item(text) for text in lines(k)], *sources(k)])
        for k in fields
        if k not in presented
    )
    number = " ".join(lines("Номер протокола"))
    day = " ".join(lines("Дата и время")) or meta.get("date", "")
    try:
        day = datetime.fromisoformat(day).strftime("%d.%m.%Y · %H:%M %z").strip()
    except ValueError:
        pass  # A manually edited date may be a human-readable string.
    duration = meta.get("duration")
    status = {
        "draft": "Черновик",
        "review": "На проверке",
        "approved": "Утверждён",
        "archived": "Архивирован",
    }[protocol["status"]]
    return word_bytes(
        {
            "title": title,
            "label": "OpenLife · ПРОТОКОЛ" + (f" / {number}" if number else ""),
            "note": " · ".join(filter(None, (day, status, meta.get("revision")))),
            "facts": [
                [
                    "Длительность\n"
                    + (stamp(duration).split(",")[0] if duration is not None else "Не указана"),
                    "Участники\n"
                    + (str(len(roster)) if roster else "Указаны в протоколе" if people else "Не указаны"),
                ],
                [
                    "Шаблон\n" + (meta.get("template") or "Не указан"),
                    "Проект\n" + (meta.get("project") or "Не указан"),
                ],
            ],
            "sections": sections,
            "closing": "Подготовлено в OpenLife · Проверьте итоги перед отправкой",
        },
        style,
    )


def xlsx(table):
    s = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
    r = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
    sheet = E.Element("worksheet", xmlns=s, attrib={"xmlns:r": r})
    rows = E.SubElement(sheet, "sheetData")
    for i, values in enumerate(table, 1):
        row = E.SubElement(rows, "row", r=str(i))
        for j, value in enumerate(values):
            cell = E.SubElement(row, "c", r=f"{chr(65 + j)}{i}", t="inlineStr")
            E.SubElement(E.SubElement(cell, "is"), "t").text = clean(value)
    rels = E.Element("Relationships", xmlns="http://schemas.openxmlformats.org/package/2006/relationships")
    if len(table) > 1:
        links = E.SubElement(sheet, "hyperlinks")
        for i, values in enumerate(table[1:], 2):
            E.SubElement(links, "hyperlink", ref=f"G{i}", attrib={"r:id": f"r{i}"})
            E.SubElement(
                rels,
                "Relationship",
                Id=f"r{i}",
                Type=r + "/hyperlink",
                Target=values[-1],
                TargetMode="External",
            )
    buf = io.BytesIO()
    with ZipFile(buf, "w", ZIP_DEFLATED) as z:
        z.writestr(
            "[Content_Types].xml",
            '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
        )
        z.writestr(
            "_rels/.rels",
            f'<Relationships xmlns="{rels.attrib["xmlns"]}"><Relationship Id="r1" Type="{r}/officeDocument" Target="xl/workbook.xml"/></Relationships>',
        )
        z.writestr(
            "xl/workbook.xml",
            f'<workbook xmlns="{s}" xmlns:r="{r}"><sheets><sheet name="Поручения" sheetId="1" r:id="r1"/></sheets></workbook>',
        )
        z.writestr(
            "xl/_rels/workbook.xml.rels",
            f'<Relationships xmlns="{rels.attrib["xmlns"]}"><Relationship Id="r1" Type="{r}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
        )
        z.writestr("xl/worksheets/sheet1.xml", E.tostring(sheet, encoding="utf-8"))
        z.writestr("xl/worksheets/_rels/sheet1.xml.rels", E.tostring(rels, encoding="utf-8"))
    return buf.getvalue()


def render(fmt, title, rid, rows, protocol, participants, mapping, style="classic", *, meta=None):
    names = {p["id"]: (p["first"] + " " + p["last"]).strip() for p in participants}

    def label(r):
        return names.get(mapping.get(r["speaker"]), r["speaker"] or "Unknown Speaker")

    if fmt == "docx":
        return docx(
            title, protocol, rid, style, participants=participants, meta=meta
        ), "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    if fmt == "xlsx":
        return xlsx(
            task_table(protocol_action_rows(protocol, participants), rid)
        ), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    if fmt == "csv":
        buf = io.StringIO()
        writer = csv.writer(buf)
        for row in task_table(protocol_action_rows(protocol, participants), rid):
            writer.writerow(
                [
                    "'" + s
                    if s.lstrip().startswith(("=", "+", "-", "@")) or s.startswith(("\t", "\r", "\n"))
                    else s
                    for s in row
                ]
            )
        return buf.getvalue().encode("utf-8-sig"), "text/csv"
    if fmt == "json":
        return json.dumps(
            {
                "version": 1,
                "recording_id": str(rid),
                "transcript": rows,
                "protocol": protocol,
                "participants": participants,
                "mapping": mapping,
            },
            ensure_ascii=False,
        ), "application/json"
    if fmt in ("srt", "vtt"):
        sep = "," if fmt == "srt" else "."
        return ("WEBVTT\n\n" if fmt == "vtt" else "") + "\n\n".join(
            f"{i}\n{stamp(r['start'], sep)} --> {stamp(r['end'], sep)}\n{label(r)}: {' '.join(r['text'].splitlines())}"
            for i, r in enumerate(rows, 1)
        ) + "\n", "text/vtt" if fmt == "vtt" else "application/x-subrip"
    if fmt == "md":
        fields = protocol["fields"].copy()
        if "Поручения" in fields:
            fields["Поручения"] = "\n".join(
                f"- {t['text']} — {t['assignee'] or 'Не назначен'}; срок: {t['deadline'] or 'не указан'}"
                + (
                    f" · [Источник {stamp(t['start'])}]({link(rid, t['start'])})"
                    if t.get("start") is not None
                    else ""
                )
                for t in protocol_action_rows(protocol, participants)
            )
        return "# " + title + "\n\n_Протокол OpenLife_\n\n" + "\n\n".join(
            "## "
            + s
            + "\n"
            + v
            + "\n"
            + "\n".join(
                f"[Источник {stamp(c['start'])}]({link(rid, c['start'])})"
                for c in protocol.get("refs", {}).get(s, [])
                if s != "Поручения"
            )
            for s, v in fields.items()
        ), "text/markdown"
    return "\n\n".join(f"[{stamp(r['start'])}] {label(r)}: {r['text']}" for r in rows), "text/plain"
