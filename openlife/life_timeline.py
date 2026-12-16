"""Read-only, owner-scoped timeline projection. No materialized memory copies."""

from datetime import timedelta
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException, Query
from pydantic import AwareDatetime, BaseModel
from sqlalchemy import Float, Uuid, and_, cast, func, literal, literal_column, or_, select, tuple_, union_all

from .auth import DB, Owner
from .models import (
    CalendarEvent,
    ConversationMark,
    Event,
    Memory,
    PersonalNote,
    Recording,
    Task,
    TranscriptSegment,
)
from .models_v2 import Insight

router = APIRouter()
Track = Literal["conversation", "moment", "event", "decision", "task", "memory", "meeting", "goal"]


class TimelineItem(BaseModel):
    id: UUID
    track: Track
    at: AwareDatetime
    label: str
    status: str | None
    recording_id: UUID | None
    segment_id: UUID | None
    start: float | None


class Cursor(BaseModel):
    before: AwareDatetime
    after_track: Track
    after_id: UUID


class TimelinePage(BaseModel):
    items: list[TimelineItem]
    next: Cursor | None


@router.get("/life/timeline", response_model=TimelinePage)
def timeline(
    user: Owner,
    session: DB,
    since: AwareDatetime,
    until: AwareDatetime,
    track: Track | None = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 40,
    before: AwareDatetime | None = None,
    after_track: Track | None = None,
    after_id: UUID | None = None,
):
    if not timedelta(0) < until - since <= timedelta(days=366):
        raise HTTPException(422, "invalid_range")
    if len({v is None for v in (before, after_track, after_id)}) != 1:
        raise HTTPException(422, "incomplete_cursor")
    s = TranscriptSegment
    r = Recording
    second = literal_column("interval '1 second'")
    branches = []

    def add(kind, entity, stamp, label, rec, status, segment, start, joins=(), extra=None):
        if track and kind != track:
            return
        stmt = select(
            literal(kind).label("track"),
            entity.id.label("id"),
            stamp.label("at"),
            label.label("label"),
            cast(rec, Uuid).label("recording_id"),
            status.label("status"),
            cast(segment, Uuid).label("segment_id"),
            cast(start, Float).label("start"),
        ).select_from(entity)
        for target, on in joins:
            stmt = stmt.join(target, on)
        stmt = stmt.where(entity.user_id == user, stamp >= since, stamp < until)
        if extra is not None:
            stmt = stmt.where(extra)
        branches.append(stmt)

    null = literal_column("NULL")

    def src(entity):
        return (s, and_(s.id == entity.segment_id, s.user_id == entity.user_id))

    parent = (r, and_(r.id == s.recording_id, r.user_id == s.user_id))
    add("conversation", r, r.recorded_at, func.coalesce(r.title, "Разговор"), r.id, r.status, null, null)
    add("meeting", CalendarEvent, CalendarEvent.starts, CalendarEvent.title, null, null, null, null)
    add(
        "goal",
        PersonalNote,
        PersonalNote.updated_at,
        PersonalNote.text,
        null,
        null,
        null,
        null,
        extra=and_(PersonalNote.kind == "goal", PersonalNote.archived.is_(False)),
    )
    m = ConversationMark
    add(
        "moment",
        m,
        r.recorded_at + second * m.start,
        func.coalesce(m.label, "Важный момент"),
        r.id,
        null,
        null,
        m.start,
        [(r, and_(m.recording_id == r.id, m.user_id == r.user_id))],
    )
    for kind, entity, stamp, label, status, extra in [
        ("memory", Memory, Memory.observed_at, Memory.summary, Memory.evidence, None),
        (
            "decision",
            Insight,
            Insight.observed_at,
            Insight.value,
            Insight.polarity,
            Insight.kind.in_(["decision", "agreement"]),
        ),
        ("event", Event, Event.occurred_at, Event.description, Event.evidence, None),
        ("task", Task, r.recorded_at + second * s.start, Task.description, Task.status, None),
    ]:
        add(
            kind,
            entity,
            stamp,
            label,
            s.recording_id,
            status,
            s.id,
            s.start,
            [src(entity), parent] if entity is Task else [src(entity)],
            extra,
        )
    feed = union_all(*branches).subquery()
    c = feed.c
    query = select(feed)
    if before is not None:
        query = query.where(
            or_(c.at < before, and_(c.at == before, tuple_(c.track, c.id) > (after_track, after_id)))
        )
    rows = session.execute(query.order_by(c.at.desc(), c.track, c.id).limit(limit + 1)).mappings().all()
    page = [dict(row) for row in rows[:limit]]
    return {
        "items": page,
        "next": {"before": page[-1]["at"], "after_track": page[-1]["track"], "after_id": page[-1]["id"]}
        if len(rows) > limit
        else None,
    }
