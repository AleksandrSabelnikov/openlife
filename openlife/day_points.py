"""Local, read-only day summary. Meeting text is not added to personal memory."""

import re
from uuid import UUID, uuid5

from sqlalchemy import func, select

from .extract import TENTATIVE
from .intelligence import PATTERNS
from .meetings.domain import observations
from .meetings.models import Meeting
from .models import Recording, TranscriptSegment

MAX_TURNS = 4000
SIGNALS = [PATTERNS[kind][1] for kind in ("decision", "agreement", "open_question")]


def visible_recordings(user, start, stop):
    hidden = select(Meeting.recording_id).where(
        Meeting.user_id == user,
        Meeting.archived.is_(True) | (Meeting.info["transcript_deleted"].astext == "true"),
    )
    records = select(Recording).where(Recording.user_id == user, Recording.id.not_in(hidden))
    if start is not None:
        records = records.where(Recording.recorded_at >= start)
    if stop is not None:
        records = records.where(Recording.recorded_at < stop)
    return records


def local_points(session, user, ids):
    seg = TranscriptSegment
    query = (
        select(
            seg.id,
            seg.recording_id,
            seg.text,
            seg.start,
            Meeting.edits[func.concat("s:", seg.id)].label("edits"),
        )
        .join(Meeting, Meeting.recording_id == seg.recording_id)
        .join(Recording, Recording.id == seg.recording_id)
        .where(
            seg.user_id == user,
            Meeting.user_id == user,
            Recording.user_id == user,
            Recording.status == "ready",
            Meeting.info["analysis"].astext == "true",
            seg.recording_id.in_(ids),
        )
        .order_by(Recording.recorded_at.desc(), seg.recording_id, seg.position)
        .limit(MAX_TURNS + 1)
    )
    result = []
    for index, segment in enumerate(session.execute(query)):
        if index == MAX_TURNS:
            return result, True
        edits = segment.edits
        if edits is None:
            sid = str(segment.id)
            edits = [dict(id=sid, text=segment.text, sources=[sid], start=segment.start, speaker="")]
        for row in edits:
            if not any(pattern.search(row["text"]) for pattern in SIGNALS):
                continue
            for item in observations([row]):
                status = item["kind"]
                if status not in ("decision", "agreement", "open_question"):
                    continue
                label = item["text"]
                result.append(
                    dict(
                        id=uuid5(segment.id, f"{row['id']}:{status}:{label}"),
                        recording_id=segment.recording_id,
                        segment_id=UUID(item["source"]),
                        start=row["start"],
                        quote=row["text"][:800],
                        label=label,
                        status=status,
                        kind="question" if status == "open_question" else "decision",
                        local_only=True,
                    )
                )
    return result, False


def normalized(text):
    return " ".join((text or "").casefold().replace("ё", "е").split()).rstrip(".!…?")


def distinct_points(points):
    unique = {}
    for point in points:
        kind = point["kind"]
        label = normalized(point["label"])
        if not label:
            continue
        if kind == "decision" and (
            TENTATIVE.search(point["label"])
            or re.search(
                r"\b(?:может|не решили|не согласовали|не договорились|не принято|не принятое|"
                r"не выбрали|не подтвердили|отменили решение|решение отменено)\b",
                label,
            )
        ):
            continue
        scope = point["recording_id"] if kind == "task" else None
        key = (kind, scope, label, normalized(point.get("assignee")), point.get("deadline"))
        # A suggestion cannot override an explicitly tracked task.
        if key not in unique or (unique[key]["status"] == "suggested" and point["status"] != "suggested"):
            unique[key] = point
    return list(unique.values())
