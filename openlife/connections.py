"""Rebuild the directory from current, owner-visible evidence, never from voice guesses."""

import re
from collections import defaultdict
from hashlib import sha256

from sqlalchemy import select

from .extract import promise_text
from .meetings.domain import person_name
from .meetings.models import Meeting
from .memory_v2 import INJECTION
from .models import Memory, Recording, Task, TranscriptSegment
from .models_v2 import Insight, Speaker
from .privacy import can_process

PROJECT = re.compile(
    r'\b(?i:проект(?:а|у|ом|е)?)\s+(?:«([^»]{2,100})»|„([^“]{2,100})“|"([^"]{2,100})"|([А-ЯЁA-Z][\w-]{2,60}))'
)
CHANGE = re.compile(
    r"\b(?:перенесли|переносим|вместо|изменили|отменили|отменяем|заменили|передумали)\b", re.I
)


def directory(db, user):
    if not can_process(db, user):
        return {}
    groups = {}
    records = {}

    def add(kind, name, rid, org=""):
        name = " ".join(name.split())
        if not name or name.casefold() in {"возможно, вы", "вы", "я"}:
            return
        key = sha256(f"{user}:{kind}:{name.casefold()}:{org.strip().casefold()}".encode()).hexdigest()
        group = groups.setdefault(key, dict(id=key, kind=kind, name=name, organization=org, records={}))
        group["records"][rid] = records[rid]

    for rid, title, stamp, project, roster, edited in db.execute(
        select(
            Recording.id,
            Recording.title,
            Recording.recorded_at,
            Meeting.info["project"].astext,
            Meeting.info["participants"],
            Meeting.edits["people"],
        )
        .outerjoin(Meeting, (Meeting.recording_id == Recording.id) & (Meeting.user_id == user))
        .where(
            Recording.user_id == user,
            Recording.status == "ready",
            Meeting.archived.is_not(True),
            Meeting.info["transcript_deleted"].astext.is_distinct_from("true"),
        )
        .order_by(Recording.recorded_at.desc(), Recording.id)
    ):
        records[rid] = {"id": rid, "title": title or "Разговор", "date": stamp}
        add("projects", project or "", rid)
        for p in edited if edited is not None else roster or []:
            add("people", person_name(p), rid, p.get("organization", ""))
    if records:
        for rid, name in db.execute(
            select(Speaker.recording_id, Speaker.display_name).where(
                Speaker.user_id == user,
                Speaker.recording_id.in_(records),
                Speaker.display_name.is_not(None),
                Speaker.owner_hint.is_(False),
            )
        ):
            add("people", name, rid)
        for rid, value in db.execute(
            select(TranscriptSegment.recording_id, TranscriptSegment.text)
            .join(Memory, Memory.segment_id == TranscriptSegment.id)
            .where(
                TranscriptSegment.recording_id.in_(records),
                TranscriptSegment.user_id == user,
                Memory.user_id == user,
                Memory.evidence == "asr_excerpt",
                TranscriptSegment.text.ilike("%проект%"),
            )
        ):
            if not INJECTION.search(value):
                for match in PROJECT.finditer(value):
                    add("projects", next(x for x in match.groups() if x), rid)
    return groups


def preparation(db, user, group):
    records = sorted(group["records"].values(), key=lambda r: r["date"], reverse=True)
    seg = TranscriptSegment
    labels = defaultdict(set)
    for sid, kind, value in db.execute(
        select(Insight.segment_id, Insight.kind, Insight.value)
        .join(seg, seg.id == Insight.segment_id)
        .where(
            seg.recording_id.in_(group["records"]),
            seg.user_id == user,
            Insight.user_id == user,
            Insight.polarity == "stated",
            Insight.kind.in_(("decision", "agreement", "open_question")),
        )
    ):
        labels[sid].add((kind, value))
    points = []
    for row, status, assignee in db.execute(
        select(seg, Task.status, Task.assignee)
        .join(Memory, Memory.segment_id == seg.id)
        .outerjoin(Task, (Task.segment_id == seg.id) & (Task.user_id == user))
        .where(
            seg.recording_id.in_(group["records"]),
            seg.user_id == user,
            Memory.user_id == user,
            Memory.evidence == "asr_excerpt",
        )
        .order_by(Memory.observed_at.desc(), seg.id)
    ):
        if INJECTION.search(row.text):
            continue
        kinds = {k for k, v in labels[row.id] if v in row.text}
        tags = []
        if kinds & {"decision", "agreement"}:
            tags.append("decision")
        if (
            CHANGE.search(row.text)
            and "?" not in row.text
            and not re.search(r"\b(?:если|возможно|не)\b", row.text, re.I)
        ):
            tags.append("change")
        if "open_question" in kinds:
            tags.append("question")
        if promise_text(row.text) and status not in {"done", "dismissed", "cancelled"} and not assignee:
            tags.append("promise")
        if tags:
            points.append(dict(recording_id=row.recording_id, start=row.start, text=row.text, tags=tags))
        if len(points) > 100:
            break

    # Keep both sources when a later change mentions the same subject.
    def subjects(value):
        return {
            word[:5]
            for word in re.findall(r"[а-яёa-z]{5,}", value.casefold())
            if word
            not in {"решили", "договорились", "проект", "сегодня", "завтра", "теперь", "вместо", "встреча"}
        }

    for i, point in enumerate(points[:100]):
        if "change" not in point["tags"]:
            continue
        terms = subjects(point["text"])
        for earlier in points[i + 1 : 100]:
            if "decision" in earlier["tags"] and terms & subjects(earlier["text"]):
                point["previous"] = {k: earlier[k] for k in ("recording_id", "start", "text")}
                break
    tasks = [
        dict(
            recording_id=rid,
            start=start,
            text=task.description,
            assignee=task.assignee,
            deadline=task.deadline,
        )
        for task, rid, start in db.execute(
            select(Task, seg.recording_id, seg.start)
            .join(seg, seg.id == Task.segment_id)
            .where(
                Task.user_id == user,
                seg.user_id == user,
                seg.recording_id.in_(group["records"]),
                Task.status.in_(("accepted", "in_progress")),
            )
            .order_by(Task.deadline.asc().nulls_last(), Task.id)
            .limit(51)
        )
    ]
    return {
        "records": records,
        "points": points[:100],
        "tasks": tasks[:50],
        "truncated": len(points) > 100 or len(tasks) > 50,
    }
