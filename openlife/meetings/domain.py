"""Recording-local editorial overlay. IDs in `sources` always refer to immutable ASR segments."""

import re
from copy import deepcopy
from datetime import date
from typing import Literal
from uuid import UUID, uuid4

from fastapi import HTTPException
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field
from sqlalchemy import select

from ..extract import ASSIGNMENT_VERB, SENTENCE_BOUNDARY, TENTATIVE, unconfirmed_action
from ..intelligence import analyze, fingerprint
from ..models import Task, TranscriptSegment
from ..models_v2 import SpeakerTurn
from .models import Meeting

SECTIONS = [
    "Организация",
    "Номер протокола",
    "Дата и время",
    "Место",
    "Председатель",
    "Секретарь",
    "Участники",
    "Краткое содержание",
    "Цель",
    "Повестка",
    "Ход обсуждения",
    "Решения",
    "Отклонённые предложения",
    "Обязательства",
    "Поручения",
    "Открытые вопросы",
    "Риски",
    "Следующие шаги",
    "Следующая встреча",
    "Согласование",
]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class Person(Strict):
    id: UUID = Field(default_factory=uuid4)
    first: str = Field(min_length=1, max_length=100)
    last: str = Field(default="", max_length=100)
    position: str = Field(default="", max_length=120)
    organization: str = Field(default="", max_length=160)
    role: str = Field(default="", max_length=100)


class Template(Strict):
    name: str = Field(min_length=1, max_length=100)
    sections: list[str] = Field(min_length=1, max_length=30)
    required: list[str] = Field(default_factory=list, max_length=30)
    analysis: bool = True


def template_spec(obj):
    spec = Template.model_validate(obj)
    if (
        any(not s.strip() or len(s) > 100 for s in spec.sections)
        or len(set(spec.sections)) != len(spec.sections)
        or not set(spec.required) <= set(spec.sections)
    ):
        raise HTTPException(422, "invalid_sections")
    return spec.model_dump()


# Meetings store a snapshot of their template; changes here affect new uploads only.
BUILTINS = {
    "0": template_spec(
        dict(
            name="Стандартная встреча",
            sections=[
                "Номер протокола",
                "Дата и время",
                "Участники",
                "Краткое содержание",
                "Цель",
                "Решения",
                "Поручения",
                "Открытые вопросы",
            ],
            required=["Дата и время"],
        )
    ),
    "1": template_spec(
        dict(
            name="Дейлик",
            sections=["Дата и время", "Что сделано", "Планы", "Блокеры"],
            required=["Дата и время"],
        )
    ),
    "2": template_spec(dict(name="Детальный", sections=SECTIONS, required=["Дата и время"])),
    "3": template_spec(
        dict(
            name="Митинг",
            sections=[
                "Дата и время",
                "Участники",
                "Цель",
                "Повестка",
                "Краткое содержание",
                "Ход обсуждения",
                "Решения",
                "Поручения",
                "Открытые вопросы",
            ],
            required=["Дата и время"],
        )
    ),
    "4": template_spec(
        dict(
            name="Стендап",
            sections=["Дата и время", "Участники", "Что сделано", "Планы", "Блокеры", "Нужна помощь"],
            required=["Дата и время"],
        )
    ),
    "5": template_spec(
        dict(
            name="Представительская встреча",
            sections=[
                "Организация",
                "Дата и время",
                "Участники",
                "Цель",
                "Краткое содержание",
                "Позиции сторон",
                "Решения",
                "Поручения",
                "Следующие шаги",
                "Открытые вопросы",
            ],
            required=["Дата и время"],
        )
    ),
    "6": template_spec(
        dict(
            name="Юридическая встреча",
            sections=[
                "Дата и время",
                "Участники",
                "Краткое содержание",
                "Предмет обсуждения",
                "Позиции сторон",
                "Упомянутые документы",
                "Решения",
                "Обязательства",
                "Риски",
                "Поручения",
                "Открытые вопросы",
            ],
            required=["Дата и время"],
        )
    ),
}


def default_workspace(record):
    return Meeting(
        recording_id=record.id,
        user_id=record.user_id,
        info={
            "title": record.title or "Разговор",
            "description": "",
            "date": record.recorded_at.isoformat(),
            "project": "",
            "organization": "",
            "language": "auto",
            "template": "0",
            "speaker_count": None,
            "participants": [],
            "analysis": True,
            "informed": True,
            "tracks": [],
            "template_spec": BUILTINS["0"],
        },
        edits={},
        protocol={},
        version=1,
        archived=False,
    )


class Info(Strict):
    title: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=3000)
    date: AwareDatetime
    project: str = Field(default="", max_length=160)
    organization: str = Field(default="", max_length=160)
    language: Literal["auto", "ru", "en", "mixed"] = "auto"
    template: str = Field(default="0", max_length=64)
    speaker_count: int | None = Field(default=None, ge=1, le=64)
    participants: list[Person] = Field(default_factory=list, max_length=100)
    analysis: bool = True
    informed: Literal[True] | None = None  # Accepted for older clients.


def machine(db, m):
    return list(
        db.scalars(
            select(TranscriptSegment)
            .where(TranscriptSegment.user_id == m.user_id, TranscriptSegment.recording_id == m.recording_id)
            .order_by(TranscriptSegment.position)
        )
    )


def transcript(m, source):
    rows = []
    for s in source:
        sid = str(s.id)
        default = [
            dict(id=sid, start=s.start, end=s.end, text=s.text, speaker=s.speaker or "", sources=[sid])
        ]
        for r in m.edits.get("s:" + sid, default):
            rows.append(
                {
                    **r,
                    "anchor": sid,
                    "speaker": m.edits.get("voice_alias", {}).get(r["speaker"], r["speaker"]),
                }
            )
    return rows


def people(m):
    return m.edits.get("people", m.info["participants"])


def person_name(p):
    return (p["first"] + " " + p["last"]).strip()


def participant_id(name, roster):
    matches = [p for p in roster if name and person_name(p) == name]
    return UUID(str(matches[0]["id"])) if len(matches) == 1 else None


def explicit_assignment(text, roster):
    """Suggest only unambiguous owners and explicit calendar dates in the quote."""
    matches = [
        p
        for p in roster
        if re.search(
            r"(?:\bответственн(?:ый|ая)|\bисполнитель|\bassignee|\bowner)\s*[:—-]\s*"
            + re.escape(person_name(p))
            + r"(?=$|[\s.,;!?])",
            text,
            re.I,
        )
    ]
    if not matches and not re.search(r"[?,;]|\b(?:если|может|возможно|или|не)\b|[.!]\s", text, re.I):
        matches = [
            p
            for p in roster
            if re.match(
                rf"^\s*(?:{re.escape(person_name(p))}|{re.escape(p['first'])})\s+"
                rf"{ASSIGNMENT_VERB}\s+",
                text,
                re.I,
            )
        ]
    found = re.findall(
        r"\b(?:срок|до|deadline|due(?: by)?)\s*[:—-]?\s*(\d{4}-\d\d-\d\d|\d\d\.\d\d\.\d{4})\b", text, re.I
    )
    deadline = None
    if len(found) == 1:
        try:
            value = found[0]
            deadline = date.fromisoformat("-".join(reversed(value.split("."))) if "." in value else value)
        except ValueError:
            pass
    owner = person_name(matches[0]) if len(matches) == 1 else None
    return owner, deadline


def protocol_action_rows(protocol, roster):
    """One read-only projection for the protocol UI and all task exports."""
    tasks = list(protocol.get("tasks", []))
    lines = [
        text.strip() for text in protocol.get("fields", {}).get("Поручения", "").splitlines() if text.strip()
    ]
    refs = protocol.get("refs", {}).get("Поручения", [])
    paired = len(lines) == len(refs)

    def key(text):
        return " ".join(re.findall(r"\w+", text.casefold()))

    for i, line in enumerate(lines):
        ref = refs[i] if paired else {}
        normalized = key(line)
        if not normalized or any(
            normalized == key(t["text"])
            or normalized == key(f"{t.get('author') or ''}: {t['text']}")
            or (
                ref.get("source")
                and t.get("source") == ref["source"]
                and len(key(t["text"])) >= 8
                and f" {key(t['text'])} " in f" {normalized} "
            )
            for t in tasks
        ):
            continue
        assignee, deadline = explicit_assignment(ref.get("text", ""), roster)
        tasks.append(
            {
                "id": f"protocol-action-{i}",
                "text": line,
                "source": ref.get("source"),
                "start": ref.get("start"),
                "assignee": assignee,
                "deadline": deadline.isoformat() if deadline else None,
                "status": "suggested",
                "priority": "normal",
            }
        )
    return tasks


def groups(db, m):
    return [
        {"start": r.start, "end": r.end, "speaker": m.edits.get("voice_alias", {}).get(r.label, r.label)}
        for r in db.scalars(
            select(SpeakerTurn)
            .where(SpeakerTurn.user_id == m.user_id, SpeakerTurn.recording_id == m.recording_id)
            .order_by(SpeakerTurn.start)
        )
    ]


def task_rows(db, m):
    stmt = (
        select(Task, TranscriptSegment)
        .join(TranscriptSegment, Task.segment_id == TranscriptSegment.id)
        .where(
            Task.user_id == m.user_id,
            TranscriptSegment.user_id == m.user_id,
            TranscriptSegment.recording_id == m.recording_id,
        )
        .order_by(TranscriptSegment.position)
    )
    return [
        {
            "id": str(t.id),
            "text": t.description,
            "assignee": t.assignee or "",
            "deadline": str(t.deadline or ""),
            "status": t.status,
            "priority": t.priority,
            "start": s.start,
            "source": str(s.id),
            **m.edits.get("task:" + str(t.id), {}),
        }
        for t, s in db.execute(stmt)
    ]


DAILY_CUES = {
    "completed": re.compile(
        r"^(?:(?:вчера|сегодня|я|мы)\s+){0,2}(?:сделал[аи]?|завершил[аи]?|закончил[аи]?|исправил[аи]?|(?:we|i) (?:finished|completed))\b",
        re.I,
    ),
    "next_steps": re.compile(
        r"^(?:(?:сегодня|завтра|я|мы)\s+){0,2}(?:планирую|планируем|сделаю|сделаем|(?:i|we) plan to)\b", re.I
    ),
}


def observations(rows):
    out = []
    for r in rows:
        for ob in analyze(r["text"]):
            if ob.kind in ("topic", "project"):
                continue
            kind = ob.kind
            if kind in ("task", "commitment") and unconfirmed_action(ob.value):
                kind = "discussion"
            if kind in ("decision", "agreement") and (
                (
                    ob.polarity == "negated"
                    and not re.match(r"^(?:мы )?(?:решили|договорились) не \w+", ob.value, re.I)
                )
                or TENTATIVE.search(ob.value)
                or re.search(r"\bможет\b", ob.value, re.I)
            ):
                kind = "discussion"
            out.append(
                dict(
                    kind=kind,
                    text=ob.value,
                    source=r["sources"][0],
                    sources=r["sources"],
                    start=r["start"],
                    speaker=r["speaker"],
                )
            )
        for pattern, kind in [
            (r"\b(?:отклонили|отвергли|rejected|declined)\b", "rejected"),
            (r"\b(?:предлагаю|предложили|suggest|propose)\b", "proposal"),
        ]:
            if re.search(pattern, r["text"], re.I):
                out.append(
                    dict(
                        kind=kind,
                        text=r["text"],
                        source=r["sources"][0],
                        sources=r["sources"],
                        start=r["start"],
                        speaker=r["speaker"],
                    )
                )
        # A standup update can contain progress and plans in the very same ASR segment.
        for sentence in SENTENCE_BOUNDARY.split(r["text"]):
            for kind, pattern in DAILY_CUES.items():
                if pattern.match(sentence.strip()) and not sentence.rstrip().endswith("?"):
                    out.append(
                        dict(
                            kind=kind,
                            text=sentence.strip(),
                            source=r["sources"][0],
                            sources=r["sources"],
                            start=r["start"],
                            speaker=r["speaker"],
                        )
                    )
    return out


def attributed_protocol(m, rows, protocol):
    """Resolve speakers from the edited transcript, never from an assignee's name."""
    if protocol.get("status") not in ("draft", "review"):
        return protocol
    names = {p["id"]: person_name(p) for p in people(m)}
    by_source = {}
    for row in rows:
        for source in row["sources"]:
            by_source.setdefault(source, set()).add(row["speaker"])

    def author(ref):
        voices = by_source.get(ref.get("source"), set())
        voice = ref.get("speaker")
        if voice not in voices:
            voice = next(iter(voices)) if len(voices) == 1 else None
        if not voice:
            return "Спикер не определён"
        return names.get(m.edits.get("mapping", {}).get(voice)) or re.sub(
            r"^speaker-(\d+)$", r"Спикер \1", voice
        )

    doc = deepcopy(protocol)
    for task in doc.get("tasks", []):
        task["author"] = author(task)
    for section, refs in doc.get("refs", {}).items():
        lines = doc["fields"].get(section, "").splitlines()
        if len(lines) == len(refs):
            # Manual prose has no source refs. Keep the underlying quotes intact.
            doc["fields"][section] = "\n".join(
                f"{author(ref)}: {ref['text']}"
                if ref.get("origin") not in ("summary", "protocol")
                and not (section == "Краткое содержание" and author(ref) == "Спикер не определён")
                and (line == ref["text"] or line.endswith(f": {ref['text']}"))
                else line
                for line, ref in zip(lines, refs)
            )
    return doc


def generate(m, rows, tasks, analysis=None):
    roster = {p["id"]: person_name(p) for p in people(m)}
    names = {label: roster.get(pid) for label, pid in m.edits.get("mapping", {}).items()}
    data = {s: "" for s in m.info["template_spec"]["sections"]}
    refs = {s: [] for s in data}
    fixed = {
        "Организация": m.info["organization"],
        "Дата и время": m.info["date"],
        "Участники": "\n".join(person_name(p) for p in people(m)),
        "Цель": m.info["description"],
    }
    for k, v in fixed.items():
        if k in data:
            data[k] = v
    kinds = {
        "agenda": "Повестка",
        "goal": "Цель",
        "next_steps": "Следующие шаги",
        "discussion": "Ход обсуждения",
        "proposal": "Ход обсуждения",
        "rejected": "Отклонённые предложения",
        "summary": "Ход обсуждения",
        "decision": "Решения",
        "agreement": "Решения",
        "commitment": "Обязательства",
        "open_question": "Открытые вопросы",
        "risk": "Риски",
        "recommendation": "Следующие шаги",
    }
    if "Блокеры" in data:
        kinds.update(
            completed="Что сделано", next_steps="Планы", commitment="Планы", task="Планы", risk="Блокеры"
        )
    if m.info["analysis"]:
        evidence = analysis if analysis is not None else [*m.edits.get("ai", []), *observations(rows)]
        if "Краткое содержание" in data:
            highlights = []
            seen = set()
            sources = set()
            for kind in (
                "decision",
                "agreement",
                "goal",
                "commitment",
                "next_steps",
                "risk",
                "open_question",
                "summary",
            ):
                for ob in evidence:
                    if len(highlights) == 3:
                        break
                    if ob["kind"] != kind or ob["source"] in sources:
                        continue
                    if kind == "summary" and re.fullmatch(
                        r"(?:(?:всем|коллеги)[, ]+)?(?:привет|здравствуйте|добрый день|спасибо|да|нет|окей|hello|hi|thanks|yes|no|okay)[.!… ]*",
                        ob["text"],
                        re.I,
                    ):
                        continue
                    identity = fingerprint(ob["text"])
                    if identity in seen:
                        continue
                    highlights.append(ob)
                    sources.add(ob["source"])
                    seen.add(identity)
            refs["Краткое содержание"] = sorted(highlights, key=lambda r: r["start"])
            data["Краткое содержание"] = "\n".join(r["text"] for r in refs["Краткое содержание"])
        for ob in evidence:
            k = kinds.get(ob["kind"])
            if (
                k not in data
                or len(refs[k]) >= 100
                or any(r["source"] == ob["source"] and r["text"] == ob["text"] for r in refs[k])
            ):
                continue
            name = names.get(ob.get("speaker"))
            data[k] += ("\n" if data[k] else "") + (f"{name}: " if name else "") + ob["text"]
            refs[k].append(ob)
    if "Поручения" in data:
        data["Поручения"] = "\n".join(t["text"] for t in tasks)
        refs["Поручения"] = [{k: t[k] for k in ("text", "source", "start")} for t in tasks]
    return {"status": "draft", "fields": data, "refs": refs, "tasks": deepcopy(tasks)}
