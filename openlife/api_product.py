"""Product surface (v2): day, conversations, exports, global search, chat history,
notifications, webhooks, admin console, per-recording SSE events."""

import asyncio
import json
import secrets
from collections import Counter
from contextlib import suppress
from datetime import date, datetime, time, timedelta
from typing import Annotated, Literal
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

import httpx
from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import JSONResponse, Response, StreamingResponse
from pydantic import AwareDatetime, BaseModel, Field
from sqlalchemy import case, delete, func, literal_column, select, update

from .agenda import upcoming
from .api_activity import owned_activity
from .auth import DB, Owner
from .config import model_settings as settings
from .connections import directory, preparation
from .day_points import distinct_points, local_points, visible_recordings
from .extract import PROMISE_VERBS, promise_recipient, promise_text
from .llm import ProviderError, authorization, endpoint
from .meetings.models import Meeting
from .memory_v2 import INJECTION, case_variants, current_excerpt, hybrid, search_terms, terms
from .model_keys import ModelOwner
from .models import (
    Bookmark,
    CalendarEvent,
    ChatTurn,
    ConversationMark,
    Memory,
    Notification,
    PersonalNote,
    Recording,
    RecordingActivity,
    ReminderPause,
    Task,
    TranscriptSegment,
    User,
    Webhook,
    now,
)
from .models_v2 import Insight, Speaker
from .personal import notes
from .privacy import can_process, lock_user
from .themes import recurring_themes

router = APIRouter(prefix="/api/v2")
IMPORTANT_KINDS = ("decision", "agreement", "deadline", "open_question")
EVENT_TYPES = ("conversation.ready", "conversation.failed", "tasks.proposed")


def tz_bounds(day: date, tz_name: str) -> tuple[datetime, datetime]:
    try:
        zone = ZoneInfo(tz_name)
    except Exception:  # noqa: BLE001
        raise HTTPException(422, "invalid_timezone") from None
    start = datetime.combine(day, time.min, tzinfo=zone)
    return start, start + timedelta(days=1)


Period = Literal["day", "week", "month"]


def period_bounds(day: date, tz_name: str, period: Period):
    start, stop = tz_bounds(day, tz_name)
    if period == "week":
        start -= timedelta(days=start.weekday())
    elif period == "month":
        start = start.replace(day=1)
    return start, stop


def owned_record(session, user, recording_id) -> Recording:
    row = session.scalar(select(Recording).where(Recording.id == recording_id, Recording.user_id == user))
    if row is None:
        raise HTTPException(404, "not_found")
    return row


def conversation_title(user: UUID):
    fallback = (
        select(func.substr(Memory.summary, 1, 120))
        .join(TranscriptSegment, TranscriptSegment.id == Memory.segment_id)
        .where(
            Memory.user_id == user,
            Memory.evidence == "asr_excerpt",
            TranscriptSegment.user_id == user,
            TranscriptSegment.recording_id == Recording.id,
        )
        .order_by(TranscriptSegment.position)
        .limit(1)
        .scalar_subquery()
    )
    return func.coalesce(func.nullif(Recording.title, ""), fallback, "Разговор")


def title_map(session, user, record_ids) -> dict[UUID, str]:
    """Earliest memory summary per recording, used as a derived conversation title."""
    if not record_ids:
        return {}
    rows = session.execute(
        select(TranscriptSegment.recording_id, Memory.summary)
        .select_from(Memory)
        .join(
            TranscriptSegment,
            (TranscriptSegment.id == Memory.segment_id) & (TranscriptSegment.user_id == Memory.user_id),
        )
        .where(
            Memory.user_id == user,
            Memory.evidence == "asr_excerpt",
            TranscriptSegment.recording_id.in_(record_ids),
        )
        .order_by(TranscriptSegment.recording_id, TranscriptSegment.position)
    ).all()
    result: dict[UUID, str] = {}
    for recording_id, summary in rows:
        if recording_id not in result:
            result[recording_id] = summary[:120]
    return result


def conversation_row(
    session,
    user,
    record: Recording,
    *,
    title: str | None,
    speaker_count: int,
    task_count: int,
    bookmarked: bool,
) -> dict:
    return {
        "id": record.id,
        "title": record.title or title or "Разговор",
        "recorded_at": record.recorded_at,
        "created_at": record.created_at,
        "status": record.status,
        "duration_seconds": record.duration_seconds,
        "speakers": speaker_count,
        "tasks": task_count,
        "bookmarked": bookmarked,
        "size_bytes": record.size_bytes,
    }


def day_highlights(session, user, ids, *, digest=False):
    """Keep the original turn beside each claim, including turns after midnight."""
    seg = TranscriptSegment
    result = []
    for model, label, kind in ((Task, Task.description, "task"), (Insight, Insight.value, "decision")):
        rows = (
            select(model, seg)
            .join(seg, seg.id == model.segment_id)
            .join(Recording, Recording.id == seg.recording_id)
            .outerjoin(Meeting, (Meeting.recording_id == seg.recording_id) & (Meeting.user_id == user))
            .where(Recording.user_id == user, Recording.status == "ready")
            .where(model.user_id == user, seg.user_id == user, seg.recording_id.in_(ids))
        )
        edits = Meeting.edits[func.concat("s:", seg.id)]
        rows = rows.where(edits.is_(None) | (edits[0]["text"].astext == seg.text))
        if model is Insight:
            decisions = Insight.kind.in_(("decision", "agreement")) & (Insight.polarity == "stated")
            rows = rows.where(decisions | (Insight.kind == "open_question") if digest else decisions)
        else:
            rows = rows.where(Task.status.in_(("accepted", "in_progress", "suggested", "done")))
        ranked = rows.with_only_columns(
            model.id,
            seg.recording_id,
            seg.id.label("segment_id"),
            seg.start,
            func.left(label, 600).label("label"),
            func.left(seg.text, 800).label("quote"),
            (Task.status if model is Task else Insight.kind).label("status"),
            *([Task.assignee, Task.deadline] if digest and model is Task else []),
            func.row_number()
            .over(partition_by=seg.recording_id, order_by=(seg.position, model.id))
            .label("rank"),
        ).subquery()
        query = select(ranked).order_by(ranked.c.rank, ranked.c.recording_id)
        query = query.limit(501) if digest else query.where(ranked.c.rank <= 3)
        for row in session.execute(query).mappings():
            item = {key: value for key, value in row.items() if key != "rank"}
            item["kind"] = "question" if row["status"] == "open_question" else kind
            result.append(item)
    return result


@router.get("/memory/commitments")
def commitments(
    user: Owner,
    session: DB,
    since: AwareDatetime | None = None,
    until: AwareDatetime | None = None,
    limit: Annotated[int, Query(ge=1, le=50)] = 20,
    offset: Annotated[int, Query(ge=0)] = 0,
    due: Literal["all", "today", "overdue", "undated"] = "all",
    tz: str = "UTC",
):
    """since/until filter the spoken date; due uses the task deadline in the viewer's calendar."""
    today = local_time(tz).date() if due in {"today", "overdue"} else None
    return open_promises(user, session, since, until, limit, offset=offset, due=due, today=today)


def open_promises(
    user, session, since, until, limit, *, for_reminders=False, offset=0, due="all", today=None
):
    if since and until and since >= until:
        raise HTTPException(422, "invalid_time_range")
    if not can_process(session, user):
        return {"items": [], "truncated": False}
    seg = TranscriptSegment
    query = (
        select(
            seg.id,
            seg.recording_id,
            seg.start,
            seg.text,
            Memory.observed_at,
            Recording.title,
            Meeting.version,
            Meeting.info["participants"].label("roster"),
            Meeting.edits["people"].label("edited"),
            Task.id.label("task_id"),
            Task.description,
            Task.assignee,
            Task.status,
            Task.deadline,
        )
        .select_from(Memory)
        .join(seg, seg.id == Memory.segment_id)
        .join(Recording, Recording.id == seg.recording_id)
        .outerjoin(Meeting, (Meeting.recording_id == Recording.id) & (Meeting.user_id == user))
        .outerjoin(Task, (Task.segment_id == seg.id) & (Task.user_id == user))
        .where(
            Memory.user_id == user,
            Memory.evidence == "asr_excerpt",
            seg.user_id == user,
            Recording.user_id == user,
            Recording.status == "ready",
            Meeting.archived.is_not(True),
            Meeting.info["transcript_deleted"].astext.is_distinct_from("true"),
            Task.meeting_assignee_id.is_(None),
            seg.tsv.bool_op("@@")(
                func.to_tsquery(
                    literal_column("'simple'::regconfig"), " | ".join(case_variants(PROMISE_VERBS))
                )
            ),
            Task.status.is_(None) | Task.status.in_(("accepted", "in_progress", "suggested")),
        )
        .order_by(Task.deadline.asc().nulls_last(), Memory.observed_at.desc(), seg.id)
    )
    if since:
        query = query.where(Memory.observed_at >= since)
    if until:
        query = query.where(Memory.observed_at < until)
    if due == "overdue":
        query = query.where(Task.deadline < today, Task.status.in_(("accepted", "in_progress")))
    elif due == "today":
        query = query.where(Task.deadline == today)
    elif due == "plan":
        query = query.where(
            (Task.deadline == today)
            | ((Task.deadline < today) & Task.status.in_(("accepted", "in_progress")))
        )
    elif due == "undated":
        query = query.where(Task.deadline.is_(None))
    if for_reminders:
        query = (
            query.where(
                Task.deadline.is_(None),
                seg.id.not_in(paused(user, "promise")),
            )
            .order_by(None)
            .order_by(Memory.observed_at.asc(), seg.id)
        )
    items = []
    for row in session.execute(query.execution_options(yield_per=100)):
        text = promise_text(row.text)
        if not text or row.assignee or INJECTION.search(row.text):
            continue
        if offset:
            offset -= 1
            continue
        if len(items) == limit:
            return {"items": items, "truncated": True}
        items.append(
            {
                "segment_id": row.id,
                "recording_id": row.recording_id,
                "start": row.start,
                "title": row.title or "Разговор",
                "observed_at": row.observed_at,
                "version": row.version,
                "task_id": row.task_id if row.description == text else None,
                "text": text,
                "recipient": promise_recipient(
                    text, row.edited if row.edited is not None else row.roster or []
                ),
                "status": row.status or "suggested",
                "deadline": row.deadline,
            }
        )
    return {"items": items, "truncated": False}


@router.get("/day")
def day(
    user: ModelOwner,
    session: DB,
    date_value: Annotated[date, Query(alias="date")],
    tz: str = "UTC",
    highlights: bool = False,
    digest: bool = False,
    period: Period = "day",
    plan: bool = False,
):
    start, stop = period_bounds(date_value, tz, period)
    stmt = visible_recordings(user, start, stop)
    records = session.scalars(stmt.order_by(Recording.recorded_at.desc(), Recording.id)).all()
    ids = [r.id for r in records]
    audio_seconds = sum(r.duration_seconds or 0 for r in records)
    task_totals, task_counts = Counter(), Counter()
    bookmarks = set()
    if ids:
        task_rows = session.execute(
            select(TranscriptSegment.recording_id, Task.status, func.count())
            .join(TranscriptSegment, TranscriptSegment.id == Task.segment_id)
            .where(
                Task.user_id == user,
                TranscriptSegment.user_id == user,
                TranscriptSegment.recording_id.in_(ids),
            )
            .group_by(TranscriptSegment.recording_id, Task.status)
        ).all()
        for rid, status, count in task_rows:
            task_totals[rid] += count
            task_counts[status] += count
        bookmarks.update(
            session.scalars(
                select(Bookmark.recording_id).where(Bookmark.user_id == user, Bookmark.recording_id.in_(ids))
            )
        )
        moments = session.scalar(
            select(func.count())
            .select_from(Insight)
            .where(
                Insight.user_id == user,
                Insight.kind.in_(IMPORTANT_KINDS),
                Insight.observed_at >= start,
                Insight.observed_at < stop,
            )
        )
    else:
        moments = 0
    titles = title_map(session, user, ids)
    speaker_counts = (
        dict(
            session.execute(
                select(Speaker.recording_id, func.count())
                .where(Speaker.user_id == user, Speaker.recording_id.in_(ids))
                .group_by(Speaker.recording_id)
            ).all()
        )
        if ids
        else {}
    )
    summary = day_digest(session, user, ids, period) if digest else {}
    if digest and not summary["truncated"]:
        task_counts = Counter(p["status"] for p in summary["digest"] if p["kind"] == "task")
    return {
        "date": date_value.isoformat(),
        "timezone": tz,
        **({"plan": commitments(user, session, until=stop, limit=5)} if plan else {}),
        **summary,
        **(recurring_themes(session, user, ids) if digest and period != "day" else {}),
        **({"highlights": day_highlights(session, user, ids) if ids else []} if highlights else {}),
        "stats": {
            "conversations": len(records),
            "audio_seconds": audio_seconds,
            "tasks_suggested": task_counts.get("suggested", 0),
            "tasks_confirmed": sum(task_counts[s] for s in ("accepted", "in_progress", "done")),
            "important_moments": moments,
        },
        "conversations": [
            conversation_row(
                session,
                user,
                r,
                title=titles.get(r.id),
                speaker_count=speaker_counts.get(r.id, 0),
                task_count=task_totals[r.id],
                bookmarked=r.id in bookmarks,
            )
            for r in records
        ],
    }


def day_digest(session, user, ids, period="day"):
    from .chat import allowed

    points = day_highlights(session, user, ids, digest=True) if ids else []
    truncated = any(n >= 501 for n in Counter(p["kind"] == "task" for p in points).values())
    if ids and period == "day" and can_process(session, user):
        extra, partial = local_points(session, user, ids)
        points.extend(extra)
        truncated |= partial
    points = distinct_points(points)
    counts = Counter()
    items = []
    for point in points:
        group = "tasks" if point["kind"] == "task" else "insights"
        counts[group] += 1
        if counts[group] <= 100:
            items.append(point)
    return {
        "digest": items,
        "truncated": truncated or len(points) > len(items),
        "ai_allowed": settings().llm_mode != "off"
        and allowed(session, user)
        and any(not p.get("local_only") for p in items),
    }


@router.post("/day/focus")
async def day_focus(
    user: ModelOwner,
    date_value: Annotated[date, Query(alias="date")],
    tz: str = "UTC",
    period: Period = "day",
):
    from sqlalchemy.orm import Session

    from .daily_focus import select_focus
    from .db import engine

    start, stop = period_bounds(date_value, tz, period)

    def snapshot():
        with Session(engine()) as session:
            ids = session.scalars(visible_recordings(user, start, stop).with_only_columns(Recording.id)).all()
            data = day_digest(session, user, ids, period)
            if not data["ai_allowed"]:
                raise HTTPException(403, "ai_not_allowed")
            return [p for p in data["digest"] if not p.get("local_only")]

    points = await asyncio.to_thread(snapshot)
    selected = await select_focus(user, points)
    if points != await asyncio.to_thread(snapshot):
        raise HTTPException(409, "day_changed")
    return {"ids": selected}


@router.get("/connections/{kind}")
def connections(kind: Literal["people", "projects"], user: Owner, session: DB, key: str | None = None):
    groups = directory(session, user)
    if key:
        group = groups.get(key)
        if not group or group["kind"] != kind:
            raise HTTPException(404, "not_found")
        return preparation(session, user, group)
    return sorted(
        [
            dict(
                id=g["id"],
                name=g["name"],
                organization=g["organization"],
                count=len(g["records"]),
                latest=max(r["date"] for r in g["records"].values()),
            )
            for g in groups.values()
            if g["kind"] == kind
        ],
        key=lambda g: g["latest"],
        reverse=True,
    )


@router.get("/briefing")
def briefing(user: Owner, session: DB, tz: str = "UTC"):
    """Local calendar summary and at most three actionable reminders, without a model call."""
    try:
        local = now().astimezone(ZoneInfo(tz))
    except (ValueError, KeyError):
        raise HTTPException(422, "invalid_timezone") from None
    today = local.date()
    tomorrow = today + timedelta(days=1)
    day = today - timedelta(days=1) if local.hour < 12 else today
    start, stop = tz_bounds(day, tz)
    ids = session.scalars(
        visible_recordings(user, start, min(stop, local))
        .where(Recording.status == "ready")
        .with_only_columns(Recording.id)
    ).all()
    points = day_digest(session, user, ids)["digest"] if ids else []
    rows = priority_tasks(session, user, today)
    sunday = today - timedelta(days=today.weekday() + 1)
    week_start, week_stop = period_bounds(sunday, tz, "week")
    weekly = session.scalar(
        visible_recordings(user, week_start, week_stop)
        .where(Recording.status == "ready")
        .with_only_columns(func.count())
    )
    pending = commitments(user, session, until=local - timedelta(days=3), limit=3)["items"]
    personal = notes(session, user, active=True) if can_process(session, user) else []
    return {
        "appointments": upcoming(session, user, 3, personal),
        "goals": [item["text"] for item in personal if item["kind"] == "goal"][:3],
        "weekly": {"end": sunday, "count": weekly},
        "pending": pending,
        "today": today,
        "tomorrow": tomorrow,
        "day": day,
        "hour": local.hour,
        "conversations": len(ids),
        "decisions": sum(p["kind"] == "decision" for p in points),
        "reminders": [dict(row) for row in rows[:3]],
        "more": len(rows) > 3,
    }


def priority_tasks(session, user, today, *, plan=False):
    tomorrow = today + timedelta(days=1)
    relevant = (Task.deadline <= tomorrow) | (Task.priority == "high")
    if plan:
        relevant = (
            Task.assignee.is_(None)
            & Task.meeting_assignee_id.is_(None)
            & ((Task.deadline <= today) | (Task.deadline.is_(None) & (Task.priority == "high")))
        )
    urgent = case(
        (Task.deadline < today, 0),
        (Task.deadline == today, 1),
        (Task.deadline == tomorrow, 2),
        else_=3,
    )
    return (
        session.execute(
            select(
                Task.id,
                Task.description,
                Task.assignee,
                Task.deadline,
                Task.priority,
                Recording.id.label("recording_id"),
                Recording.title,
                TranscriptSegment.start,
            )
            .select_from(Task)
            .join(TranscriptSegment, TranscriptSegment.id == Task.segment_id)
            .join(Recording, Recording.id == TranscriptSegment.recording_id)
            .join(Meeting, Meeting.recording_id == Recording.id)
            .where(
                Task.user_id == user,
                TranscriptSegment.user_id == user,
                Meeting.user_id == user,
                Recording.user_id == user,
                Meeting.archived.is_(False),
                Recording.status == "ready",
                Task.status.in_(("accepted", "in_progress")),
                relevant,
            )
            .order_by(urgent, (Task.priority == "high").desc(), Task.deadline.asc().nulls_last(), Task.id)
            .limit(11 if plan else 4)
        )
        .mappings()
        .all()
    )


@router.get("/briefing/today")
def today_plan(user: Owner, session: DB, tz: str = "UTC"):
    local = local_time(tz)
    if not can_process(session, user):
        return {"processing_required": True}
    today = local.date()
    _, stop = tz_bounds(today, tz)
    tasks = priority_tasks(session, user, today, plan=True)
    promises = open_promises(user, session, None, None, 10, due="plan", today=today)
    stale = open_promises(user, session, None, local - timedelta(days=3), 3, for_reminders=True)
    events = (
        session.execute(
            select(CalendarEvent.id, CalendarEvent.title, CalendarEvent.starts)
            .where(
                CalendarEvent.user_id == user,
                CalendarEvent.starts >= local,
                CalendarEvent.starts < stop,
            )
            .order_by(CalendarEvent.starts)
            .limit(11)
        )
        .mappings()
        .all()
    )
    return {
        "today": today,
        "appointments": [dict(row) for row in events[:10]],
        "reminders": [dict(row) for row in tasks[:10]],
        "pending": promises["items"] + stale["items"],
        "more_tasks": len(tasks) > 10,
        "more_events": len(events) > 10,
        "more_promises": promises["truncated"] or stale["truncated"],
    }


@router.get("/stats/conversations")
def conversation_count(
    user: Owner, session: DB, since: AwareDatetime, until: AwareDatetime
) -> dict[str, int]:
    if since >= until:
        raise HTTPException(422, "invalid_time_range")
    total, seconds = session.execute(
        select(func.count(), func.coalesce(func.sum(Recording.duration_seconds), 0)).where(
            Recording.user_id == user, Recording.recorded_at >= since, Recording.recorded_at < until
        )
    ).one()
    return {"count": total, "audio_seconds": seconds}


@router.get("/conversations")
def conversations(
    user: Owner,
    session: DB,
    limit: int = Query(30, ge=1, le=100),
    offset: int = Query(0, ge=0, le=10_000),
    since: AwareDatetime | None = None,
    until: AwareDatetime | None = None,
    title: str = Query("", max_length=120),
    created_since: AwareDatetime | None = None,
    created_until: AwareDatetime | None = None,
    bookmarked_only: bool = False,
    after_time: AwareDatetime | None = None,
    after_id: UUID | None = None,
):
    if (since and until and since >= until) or (
        created_since and created_until and created_since >= created_until
    ):
        raise HTTPException(422, "invalid_time_range")
    stmt = select(Recording).where(Recording.user_id == user)
    if (after_time is None) != (after_id is None) or (after_id is not None and offset):
        raise HTTPException(422, "invalid_cursor")
    if after_time is not None and after_id is not None:
        # Match the mixed DESC/ASC sort. The previous row may already have been deleted.
        stmt = stmt.where(
            (Recording.recorded_at < after_time)
            | ((Recording.recorded_at == after_time) & (Recording.id > after_id))
        )
    if title.strip():
        stmt = stmt.where(conversation_title(user).icontains(title.strip(), autoescape=True))
    if created_since:
        stmt = stmt.where(Recording.created_at >= created_since)
    if created_until:
        stmt = stmt.where(Recording.created_at < created_until)
    if bookmarked_only:
        stmt = stmt.where(Recording.id.in_(select(Bookmark.recording_id).where(Bookmark.user_id == user)))
    if since:
        stmt = stmt.where(Recording.recorded_at >= since)
    if until:
        stmt = stmt.where(Recording.recorded_at < until)
    records = session.scalars(
        stmt.order_by(Recording.recorded_at.desc(), Recording.id).offset(offset).limit(limit)
    ).all()
    ids = [r.id for r in records]
    if not ids:
        return []
    titles = title_map(session, user, [r.id for r in records if not r.title])
    stats = dict(
        session.execute(
            select(TranscriptSegment.recording_id, func.count(Task.id))
            .outerjoin(Task, Task.segment_id == TranscriptSegment.id)
            .where(TranscriptSegment.user_id == user, TranscriptSegment.recording_id.in_(ids))
            .group_by(TranscriptSegment.recording_id)
        ).all()
    )
    speakers = dict(
        session.execute(
            select(Speaker.recording_id, func.count())
            .where(Speaker.user_id == user, Speaker.recording_id.in_(ids))
            .group_by(Speaker.recording_id)
        ).all()
    )
    bookmarks = set(
        session.scalars(
            select(Bookmark.recording_id).where(Bookmark.user_id == user, Bookmark.recording_id.in_(ids))
        ).all()
    )
    phases = {
        row.recording_id: ("cancel_requested" if row.cancel_requested else row.events[-1]["stage"])
        for row in session.scalars(
            select(RecordingActivity).where(
                RecordingActivity.recording_id.in_([r.id for r in records if r.status == "queued"])
            )
        )
        if row.events or row.cancel_requested
    }
    return [
        {
            **conversation_row(
                session,
                user,
                r,
                title=titles.get(r.id),
                speaker_count=speakers.get(r.id, 0),
                task_count=stats.get(r.id, 0),
                bookmarked=r.id in bookmarks,
            ),
            "phase": phases.get(r.id),
        }
        for r in records
    ]


class TitleUpdate(BaseModel):
    title: str = Field(min_length=1, max_length=120, pattern=r"\S")


@router.patch("/conversations/{recording_id}")
def rename(recording_id: UUID, body: TitleUpdate, user: Owner, session: DB):
    record = owned_record(session, user, recording_id)
    record.title = body.title
    session.commit()
    return {"id": record.id, "title": record.title}


@router.get("/conversations/{recording_id}/marks")
def marks(recording_id: UUID, user: Owner, session: DB):
    owned_record(session, user, recording_id)
    return [
        {"id": row.id, "start": row.start, "end": row.end, "label": row.label}
        for row in session.scalars(
            select(ConversationMark)
            .where(ConversationMark.recording_id == recording_id, ConversationMark.user_id == user)
            .order_by(ConversationMark.start)
        )
    ]


class MarkCreate(BaseModel):
    start: float = Field(ge=0, le=86_400)
    end: float = Field(ge=0, le=86_400)
    label: str | None = Field(default=None, min_length=1, max_length=120, pattern=r"\S")

    def check(self):
        # end == start is a legitimate point mark ("moment" set while recording).
        if self.end < self.start:
            raise ValueError("end must be after start")
        return self


@router.post("/conversations/{recording_id}/marks", status_code=201)
def add_mark(recording_id: UUID, body: MarkCreate, user: Owner, session: DB):
    record = owned_record(session, user, recording_id)
    if record.status in ("cancelled", "upload_failed"):
        raise HTTPException(409, "recording_not_ready")
    row = ConversationMark(
        recording_id=recording_id, user_id=user, start=body.start, end=body.end, label=body.label
    )
    session.add(row)
    try:
        session.commit()
    except Exception:  # noqa: BLE001 - unique (recording, user, start)
        session.rollback()
        raise HTTPException(409, "mark_conflict") from None
    return {"id": row.id}


@router.post("/conversations/{recording_id}/bookmark")
def add_bookmark(recording_id: UUID, user: Owner, session: DB):
    record = owned_record(session, user, recording_id)
    if record.status != "ready":
        raise HTTPException(409, "recording_not_ready")
    session.merge(Bookmark(user_id=user, recording_id=recording_id))
    session.commit()
    return {"bookmarked": True}


@router.delete("/conversations/{recording_id}/bookmark", status_code=204)
def remove_bookmark(recording_id: UUID, user: Owner, session: DB):
    owned_record(session, user, recording_id)
    session.query(Bookmark).filter(Bookmark.user_id == user, Bookmark.recording_id == recording_id).delete()
    session.commit()
    return Response(status_code=204)


@router.get("/bookmarks")
def bookmarks(user: Owner, session: DB):
    pairs = session.execute(
        select(Recording, Bookmark)
        .join(Bookmark, (Bookmark.recording_id == Recording.id) & (Bookmark.user_id == Recording.user_id))
        .where(Recording.user_id == user)
        .order_by(Bookmark.created_at.desc())
        .limit(100)
    )
    records = [record for record, _ in pairs]
    if not records:
        return []
    ids = [r.id for r in records]
    titles = title_map(session, user, ids)
    speakers = dict(
        session.execute(
            select(Speaker.recording_id, func.count())
            .where(Speaker.user_id == user, Speaker.recording_id.in_(ids))
            .group_by(Speaker.recording_id)
        ).all()
    )
    return [
        conversation_row(
            session,
            user,
            r,
            title=titles.get(r.id),
            speaker_count=speakers.get(r.id, 0),
            task_count=0,
            bookmarked=True,
        )
        for r in records
    ]


def export_document(session, user, record: Recording):
    from .memory_v2 import conversation
    from .minutes import draft

    conv = conversation(session, user, record.id)
    doc = draft(session, user, record.id)
    return {
        "format": "openlife.conversation/1",
        "conversation": conv,
        "minutes": doc,
        "marks": [
            {"start": row.start, "end": row.end, "label": row.label}
            for row in session.scalars(
                select(ConversationMark).where(
                    ConversationMark.recording_id == record.id, ConversationMark.user_id == user
                )
            )
        ],
        "tasks": [
            {
                "id": row.id,
                "description": row.description,
                "status": row.status,
                "deadline": row.deadline,
                "assignee": row.assignee,
                "priority": row.priority,
            }
            for row in session.scalars(
                select(Task)
                .join(TranscriptSegment, TranscriptSegment.id == Task.segment_id)
                .where(Task.user_id == user, TranscriptSegment.recording_id == record.id)
            )
        ],
    }


def markdown_export(session, user, record: Recording) -> str:
    from .media import timecode
    from .minutes import draft

    doc = draft(session, user, record.id)
    lines = [f"# {record.title or 'Разговор'}", ""]
    if record.recorded_at:
        lines.append(f"Записан: {record.recorded_at.isoformat()}")
    if record.duration_seconds:
        lines.append(f"Длительность: {timecode(record.duration_seconds)}")
    lines.append("")
    for section in doc["sections"]:
        if not section["items"]:
            continue
        lines.append(f"## {section['title']}")
        lines.append("")
        for item in section["items"]:
            prefix = f"({item['status']}) " if item["status"] else ""
            lines.append(f"- {prefix}{item['text']} _[{timecode(item['start'])}]_")
        lines.append("")
    return "\n".join(lines)


@router.get("/conversations/{recording_id}/export.md")
def export_md(recording_id: UUID, user: Owner, session: DB):
    record = owned_record(session, user, recording_id)
    if record.status != "ready":
        raise HTTPException(409, "recording_not_ready")
    return Response(
        markdown_export(session, user, record),
        media_type="text/markdown; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="openlife-{recording_id}.md"',
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.get("/conversations/{recording_id}/export.json")
def export_json(recording_id: UUID, user: Owner, session: DB):
    record = owned_record(session, user, recording_id)
    if record.status != "ready":
        raise HTTPException(409, "recording_not_ready")
    payload = export_document(session, user, record)
    return JSONResponse(
        payload, headers={"Content-Disposition": f'attachment; filename="openlife-{recording_id}.json"'}
    )


class GlobalQuery(BaseModel):
    query: str = Field(min_length=1, max_length=500, pattern=r"\S")
    limit: int = Field(8, ge=1, le=25)
    meetings_only: bool = False
    connections: bool = False


@router.post("/search/global")
def search_global(body: GlobalQuery, user: Owner, session: DB):
    cfg = literal_column("'simple'::regconfig")
    tokens = terms(body.query)
    tsquery = None
    if tokens:
        tsquery = func.to_tsquery(cfg, " | ".join(search_terms(tokens)))
    title = conversation_title(user)
    matches = session.execute(
        select(Recording.id, title.label("title"), Recording.recorded_at, Recording.status)
        .where(Recording.user_id == user, title.icontains(body.query.strip(), autoescape=True))
        .order_by(Recording.recorded_at.desc(), Recording.id)
        .limit(body.limit)
    ).mappings()
    results: dict[str, list[dict]] = {"conversations": [dict(row) for row in matches]}

    if tsquery is not None:
        segments = (
            session.execute(
                select(TranscriptSegment)
                .where(
                    TranscriptSegment.user_id == user,
                    TranscriptSegment.tsv.bool_op("@@")(tsquery),
                )
                .order_by(func.ts_rank_cd(TranscriptSegment.tsv, tsquery).desc(), TranscriptSegment.position)
                .limit(body.limit * 2)
            )
            .scalars()
            .all()
        )
        results["transcripts"] = [
            {
                "recording_id": s.recording_id,
                "segment_id": s.id,
                "start": s.start,
                "end": s.end,
                "text": s.text[:300],
            }
            for s in segments
        ][: body.limit]
        matched = {row["id"] for row in results["conversations"]}
        hit_records = list(dict.fromkeys(s.recording_id for s in segments if s.recording_id not in matched))
        hit_records = hit_records[: body.limit - len(matched)]
        if hit_records:
            recs = session.scalars(
                select(Recording).where(Recording.id.in_(hit_records), Recording.user_id == user)
            ).all()
            rec_titles = title_map(session, user, [r.id for r in recs])
            results["conversations"].extend(
                {
                    "id": r.id,
                    "title": r.title or rec_titles.get(r.id) or "Разговор",
                    "recorded_at": r.recorded_at,
                    "status": r.status,
                }
                for r in recs
            )
    if body.meetings_only:
        if body.connections and len(body.query.strip()) >= 2:
            needle = body.query.strip().casefold()
            results["connections"] = [
                {"id": g["id"], "kind": g["kind"], "name": g["name"], "organization": g["organization"]}
                for g in directory(session, user).values()
                if needle in (g["name"] + " " + g["organization"]).casefold()
            ][: body.limit]
        return {k: v for k, v in results.items() if v}
    if tsquery is not None:
        tasks = session.scalars(
            select(Task).where(Task.user_id == user, Task.tsv.bool_op("@@")(tsquery)).limit(5)
        ).all()
        results["tasks"] = [
            {"id": t.id, "description": t.description[:300], "status": t.status} for t in tasks
        ]
        moments = session.scalars(
            select(Insight)
            .where(
                Insight.user_id == user,
                Insight.kind.in_(IMPORTANT_KINDS),
                Insight.tsv.bool_op("@@")(tsquery),
            )
            .limit(5)
        ).all()
        results["moments"] = [
            {"id": m.id, "kind": m.kind, "value": m.value[:300], "observed_at": m.observed_at}
            for m in moments
        ]

    memory_hits = hybrid(session, user, body.query, limit=body.limit, dense=True)
    if memory_hits:
        results["memory"] = memory_hits
    return {k: v for k, v in results.items() if v}


@router.delete("/chat/history", status_code=204)
def clear_chat_history(user: Owner, session: DB):
    lock_user(session, user)
    session.execute(delete(ChatTurn).where(ChatTurn.user_id == user))
    session.commit()
    return Response(status_code=204)


@router.get("/chat/history")
def chat_history(user: Owner, session: DB, limit: int = Query(50, ge=1, le=200)):
    if not can_process(session, user):
        return []
    rows = session.scalars(
        select(ChatTurn)
        .where(ChatTurn.user_id == user)
        .order_by(ChatTurn.created_at.desc(), ChatTurn.id)
        .limit(limit)
    ).all()
    ids = {
        UUID(claim["source"]["segment_id"])
        for row in rows
        for claim in row.claims
        if claim["source"].get("quote")
    }
    current = {
        str(sid): (text, title, recorded_at)
        for sid, text, title, recorded_at in session.execute(
            select(TranscriptSegment.id, TranscriptSegment.text, Recording.title, Recording.recorded_at)
            .join(Recording, Recording.id == TranscriptSegment.recording_id)
            .join(Memory, Memory.segment_id == TranscriptSegment.id)
            .where(
                Recording.user_id == user,
                TranscriptSegment.user_id == user,
                Memory.user_id == user,
                Memory.evidence == "asr_excerpt",
                TranscriptSegment.id.in_(ids),
                current_excerpt(user),
            )
        )
    }
    return [
        {
            "id": row.id,
            "question": row.question,
            "thread_id": row.thread_id or row.id,
            "context": row.context,
            "kind": row.kind,
            "mode": row.mode,
            "claims": [
                {
                    **claim,
                    "title": current[claim["source"]["segment_id"]][1],
                    "recorded_at": current[claim["source"]["segment_id"]][2],
                }
                for claim in row.claims
            ],
            "usage": row.usage,
            "created_at": row.created_at,
        }
        for row in rows
        if all(
            c["source"].get("quote")
            and (entry := current.get(c["source"]["segment_id"]))
            and entry[0] == c["source"]["quote"]
            for c in row.claims
        )
    ]


def paused(user, kind):
    return select(ReminderPause.source_id).where(
        ReminderPause.user_id == user, ReminderPause.kind == kind, ReminderPause.until > now()
    )


def local_time(tz):
    try:
        return now().astimezone(ZoneInfo(tz))
    except (ValueError, KeyError):
        raise HTTPException(422, "invalid_timezone") from None


def reminders_for(session, user, local):
    """Resolve current sources on demand; never persist a copy in the notification feed."""
    if not can_process(session, user):
        return []
    today = local.date()
    tasks = session.execute(
        select(Task, TranscriptSegment.recording_id, TranscriptSegment.start)
        .join(TranscriptSegment, TranscriptSegment.id == Task.segment_id)
        .join(Recording, Recording.id == TranscriptSegment.recording_id)
        .where(
            Task.user_id == user,
            TranscriptSegment.user_id == user,
            Recording.user_id == user,
            Recording.status == "ready",
            Task.status.in_(("accepted", "in_progress")),
            Task.deadline <= today + timedelta(days=1),
            Task.assignee.is_(None),
            Task.meeting_assignee_id.is_(None),
            Task.id.not_in(paused(user, "task")),
        )
        .order_by(Task.deadline, Task.id)
        .limit(3)
    )
    items = [
        dict(
            kind="task",
            id=task.id,
            text=task.description,
            deadline=task.deadline,
            days=(task.deadline - today).days,
            recording_id=rid,
            start=start,
        )
        for task, rid, start in tasks
    ]
    promises = open_promises(user, session, None, now() - timedelta(days=3), 2, for_reminders=True)
    for row in promises["items"]:
        items.append(
            dict(
                kind="promise",
                id=row["segment_id"],
                text=row["text"],
                days=(today - row["observed_at"].astimezone(local.tzinfo).date()).days,
                recording_id=row["recording_id"],
                start=row["start"],
            )
        )
    goal = session.scalar(
        select(PersonalNote)
        .where(
            PersonalNote.user_id == user,
            PersonalNote.kind == "goal",
            PersonalNote.archived.is_(False),
            PersonalNote.updated_at <= now() - timedelta(days=7),
            PersonalNote.id.not_in(paused(user, "goal")),
        )
        .order_by(PersonalNote.updated_at, PersonalNote.id)
        .limit(1)
    )
    if goal:
        items.append(dict(kind="goal", id=goal.id, text=goal.text))
    return items


@router.get("/reminders")
def reminders(user: Owner, session: DB, tz: str = "UTC"):
    return reminders_for(session, user, local_time(tz))


class Snooze(BaseModel):
    kind: Literal["task", "promise", "goal"]
    id: UUID
    days: Literal[1, 7]


@router.post("/reminders/snooze")
def snooze(body: Snooze, user: Owner, session: DB, tz: str = "UTC"):
    local = local_time(tz)
    lock_user(session, user)
    items = reminders_for(session, user, local)
    if not any(row["kind"] == body.kind and row["id"] == body.id for row in items):
        raise HTTPException(409, "reminder_changed")
    until = datetime.combine(local.date() + timedelta(days=body.days), time.min, local.tzinfo)
    session.merge(ReminderPause(user_id=user, kind=body.kind, source_id=body.id, until=until))
    session.commit()
    return reminders_for(session, user, local)


@router.get("/notifications")
def notifications(user: Owner, session: DB, limit: int = Query(30, ge=1, le=100)):
    rows = session.scalars(
        select(Notification)
        .where(Notification.user_id == user, Notification.created_at <= now())
        .order_by(Notification.created_at.desc())
        .limit(limit)
    ).all()
    unread = session.scalar(
        select(func.count())
        .select_from(Notification)
        .where(Notification.user_id == user, Notification.read_at.is_(None), Notification.created_at <= now())
    )
    return {
        "items": [
            {
                "id": row.id,
                "kind": row.kind,
                "payload": row.payload,
                "created_at": row.created_at,
                "read": row.read_at is not None,
            }
            for row in rows
        ],
        "unread": unread,
    }


class ReadNotification(BaseModel):
    ids: list[UUID] | None = None


@router.post("/notifications/read")
def mark_read(body: ReadNotification, user: Owner, session: DB):
    stmt = (
        update(Notification)
        .where(Notification.user_id == user, Notification.read_at.is_(None), Notification.created_at <= now())
        .values(read_at=now())
    )
    if body.ids is not None:
        stmt = stmt.where(Notification.id.in_(body.ids))
    result = session.execute(stmt)
    session.commit()
    return {"read": result.rowcount or 0}


class WebhookCreate(BaseModel):
    url: str = Field(min_length=8, max_length=500, pattern=r"^https?://")
    events: list[str] = Field(min_length=1, max_length=3)

    def check(self):
        import httpx

        parsed = httpx.URL(self.url)
        if parsed.userinfo or parsed.fragment or parsed.scheme not in ("http", "https"):
            raise ValueError("invalid_webhook_url")
        unknown = set(self.events) - set(EVENT_TYPES)
        if unknown:
            raise ValueError("unknown_events")
        return self


@router.post("/webhooks", status_code=201)
def create_webhook(body: WebhookCreate, user: Owner, session: DB):
    row = Webhook(
        user_id=user,
        url=body.url,
        events=" ".join(dict.fromkeys(body.events)),
        secret=secrets.token_urlsafe(24),
    )
    session.add(row)
    session.commit()
    return {"id": row.id, "url": row.url, "events": row.events.split(), "secret": row.secret}


@router.get("/webhooks")
def list_webhooks(user: Owner, session: DB):
    return [
        {
            "id": row.id,
            "url": row.url,
            "events": row.events.split(),
            "active": row.active,
            "created_at": row.created_at,
        }
        for row in session.scalars(
            select(Webhook).where(Webhook.user_id == user).order_by(Webhook.created_at)
        )
    ]


@router.delete("/webhooks/{webhook_id}", status_code=204)
def delete_webhook(webhook_id: UUID, user: Owner, session: DB):
    row = session.scalar(select(Webhook).where(Webhook.id == webhook_id, Webhook.user_id == user))
    if row is None:
        raise HTTPException(404, "not_found")
    session.delete(row)
    session.commit()
    return Response(status_code=204)


def admin_only(user: Owner, session: DB):
    if not session.get(User, user).is_admin:
        raise HTTPException(403, "admin_required")


@router.get("/admin/overview")
def admin_overview(user: Owner, session: DB):
    admin_only(user, session)
    cfg = settings()
    statuses = dict(session.execute(select(Recording.status, func.count()).group_by(Recording.status)).all())
    storage_bytes = session.scalar(select(func.coalesce(func.sum(Recording.size_bytes), 0)))
    audio_seconds = session.scalar(select(func.coalesce(func.sum(Recording.duration_seconds), 0)))
    return {
        "users": session.scalar(select(func.count()).select_from(User)),
        "recordings": statuses,
        "storage_bytes": storage_bytes,
        "audio_seconds": audio_seconds,
        "models": {
            "asr": {"remote_url": cfg.remote_asr_url},
            "embedding": {
                "provider": cfg.embedding_provider,
                "model": cfg.embedding_model,
                "dim": cfg.embedding_dim,
            },
            "llm": {"mode": cfg.llm_mode, "model": cfg.llm_model},
            "reranker": cfg.reranking_model,
        },
    }


@router.get("/admin/users")
def admin_users(user: Owner, session: DB):
    admin_only(user, session)
    counts = dict(session.execute(select(Recording.user_id, func.count()).group_by(Recording.user_id)).all())
    rows = session.scalars(select(User).order_by(User.created_at)).all()
    return [
        {
            "id": row.id,
            "email": row.email,
            "blocked": row.blocked,
            "name": row.name,
            "is_admin": row.is_admin,
            "created_at": row.created_at,
            "recordings": counts.get(row.id, 0),
        }
        for row in rows
    ]


@router.get("/admin/jobs")
def admin_jobs(user: Owner, session: DB, limit: int = Query(50, ge=1, le=200)):
    admin_only(user, session)
    rows = session.execute(
        select(Recording, User.email, RecordingActivity.started_at, RecordingActivity.finished_at)
        .join(User, User.id == Recording.user_id)
        .outerjoin(RecordingActivity, RecordingActivity.recording_id == Recording.id)
        .order_by(Recording.created_at.desc())
        .limit(limit)
    ).all()
    return [
        {
            "id": r.id,
            "user": email,
            "status": r.status,
            "error_code": r.error_code,
            "attempts": r.attempts,
            "created_at": r.created_at,
            "duration_seconds": r.duration_seconds,
            "processing_seconds": (finished - started).total_seconds() if finished and started else None,
        }
        for r, email, started, finished in rows
    ]


@router.get("/admin/models")
async def admin_models(user: Owner, session: DB):
    admin_only(user, session)
    cfg = settings()
    probe: dict[str, dict] = {}
    if cfg.remote_asr_url:
        from .remote_asr import GROQ_MODEL, GROQ_URL, MODEL, asr_url, groq_request

        try:
            async with httpx.AsyncClient(timeout=5, trust_env=False, follow_redirects=False) as client:
                groq = cfg.remote_asr_url == GROQ_URL
                if groq:
                    res = await client.get(**await asyncio.to_thread(groq_request, "models"))
                else:
                    res = await client.get(asr_url(cfg.remote_asr_url).copy_with(path="/v1/models"))
                ids = {r["id"] for r in res.json()["data"]} if res.status_code == 200 else set()
                probe["asr"] = {"available": GROQ_MODEL in ids if groq else ids == {MODEL}}
        except (httpx.HTTPError, KeyError, TypeError, ValueError, ProviderError):
            probe["asr"] = {"available": False}
    if cfg.embedding_provider in {"compatible", "local"}:
        try:
            from .models_gateway import embedding_provider

            (vector,) = embedding_provider().embed(["probe"])
            # A dimension mismatch means every new recording would fail at the
            # embedding step, so surface it in the operator console.
            probe["embedding"] = {
                "available": True,
                "dim": len(vector),
                "expected_dim": cfg.embedding_dim,
                "dim_mismatch": len(vector) != cfg.embedding_dim,
            }
        except Exception:  # noqa: BLE001
            probe["embedding"] = {"available": False}
    if cfg.llm_mode != "off":
        base = cfg.llm_url or cfg.compatible_url
        try:
            url, headers, extensions = endpoint(base, "models")
            headers.update(authorization(for_llm=True))
            async with httpx.AsyncClient(timeout=8, trust_env=False, follow_redirects=False) as client:
                response = await client.get(url, headers=headers, extensions=extensions)
            probe["llm"] = {"available": response.status_code == 200, "status": response.status_code}
        except Exception:  # noqa: BLE001
            probe["llm"] = {"available": False}
    return {"models": admin_overview(user, session)["models"], "probe": probe}


@router.get("/admin/usage")
def admin_usage(user: Owner, session: DB):
    admin_only(user, session)
    from sqlalchemy import BigInteger

    tokens = session.execute(
        select(
            func.coalesce(
                func.sum(func.cast(func.coalesce(ChatTurn.usage["prompt_tokens"].astext, "0"), BigInteger)), 0
            ),
            func.coalesce(
                func.sum(
                    func.cast(func.coalesce(ChatTurn.usage["completion_tokens"].astext, "0"), BigInteger)
                ),
                0,
            ),
        )
    ).one()
    return {
        "recordings": session.scalar(select(func.count()).select_from(Recording)),
        "audio_seconds": session.scalar(select(func.coalesce(func.sum(Recording.duration_seconds), 0))),
        "storage_bytes": session.scalar(select(func.coalesce(func.sum(Recording.size_bytes), 0))),
        "chat_calls": session.scalar(select(func.count()).select_from(ChatTurn)),
        "llm_tokens": {"prompt": tokens[0], "completion": tokens[1]},
        "memories": session.scalar(select(func.count()).select_from(Memory)),
    }


@router.get("/admin/health")
def admin_health(user: Owner, session: DB):
    admin_only(user, session)

    cfg = settings()
    checks: dict[str, str] = {
        "database": "ok",
        "migrations": session.scalar(text_version(session)) or "unknown",
    }
    if cfg.desktop_dir:
        import threading

        checks["storage"] = "ok" if (cfg.desktop_dir / "objects").is_dir() else "fail"
        checks["worker"] = "ok" if any(t.name == "desktop-worker" for t in threading.enumerate()) else "fail"
        return checks
    try:
        from redis import Redis

        with Redis.from_url(
            cfg.redis_url.get_secret_value(), socket_timeout=2, socket_connect_timeout=2
        ) as redis:
            checks["redis"] = "ok" if redis.ping() else "fail"
            checks["scheduler"] = "ok" if redis.exists("openlife:health:scheduler") else "unknown"
            checks["worker"] = "ok" if redis.exists("openlife:health:worker") else "unknown"
    except Exception:  # noqa: BLE001
        checks["redis"] = "fail"
    try:
        from . import storage

        storage.s3().head_bucket(Bucket=cfg.s3_bucket)
        checks["storage"] = "ok"
    except Exception:  # noqa: BLE001
        checks["storage"] = "fail"
    return checks


def text_version(session):
    from sqlalchemy import text

    return text("SELECT version_num FROM alembic_version")


STAGE_TYPES = {
    "queued": "processing.queued",
    "starting": "processing.started",
    "downloading": "audio.upload.completed",
    "normalizing": "processing.normalizing",
    "transcribing": "transcript.processing",
    "diarizing": "diarization.processing",
    "extracting": "extraction.processing",
    "embedding": "memory.indexing",
    "saving": "processing.saving",
    "ready": "conversation.ready",
    "failed": "processing.failed",
    "cancelled": "processing.cancelled",
}


class AgentRun(BaseModel):
    instruction: str = Field(min_length=3, max_length=500, pattern=r"\S")


@router.post("/agents/run")
async def agent_run(body: AgentRun, user: ModelOwner, request: Request):
    if settings().deployment_mode == "cloud":
        raise HTTPException(403, "agent_not_enabled")
    from .agent import run_agent

    run_id = str(uuid4())
    queue: asyncio.Queue = asyncio.Queue()
    sequence = 0

    async def emit(event_type: str, payload: dict):
        nonlocal sequence
        sequence += 1
        envelope = {
            "schema_version": 1,
            "event_id": str(uuid4()),
            "resource_id": run_id,
            "run_id": run_id,
            "sequence": sequence,
            "type": event_type,
            "occurred_at": now().isoformat(),
            "payload": payload,
        }
        queue.put_nowait(f"event: agent\ndata: {json.dumps(envelope, ensure_ascii=False)}\n\n")

    async def stream():
        task = asyncio.create_task(run_agent(user, body.instruction, emit))
        task.add_done_callback(lambda _: queue.put_nowait(None))
        try:
            while True:
                if await request.is_disconnected():
                    task.cancel()
                    return
                try:
                    chunk = await asyncio.wait_for(queue.get(), timeout=8)
                except TimeoutError:
                    yield ": connected\n\n"
                    continue
                if chunk is None:
                    break
                yield chunk
        finally:
            if not task.done():
                task.cancel()
            with suppress(asyncio.CancelledError):
                await task

    return StreamingResponse(
        stream(),
        media_type="text/event-stream",
        headers={"X-Accel-Buffering": "no", "Cache-Control": "no-store"},
    )


@router.get("/activity/{recording_id}/events")
async def activity_events(recording_id: UUID, user: Owner, request: Request):
    """SSE stream of the durable activity log. The server re-reads the snapshot;
    clients reconnect with the last seen sequence."""
    from sqlalchemy.orm import Session as ORMSession

    from .db import engine

    query = owned_activity(user, Recording.id == recording_id)
    last_seen = 0
    terminal_seen = False

    async def stream():
        nonlocal last_seen, terminal_seen
        started_at = asyncio.get_running_loop().time()
        while not terminal_seen:
            if await request.is_disconnected():
                return
            if asyncio.get_running_loop().time() - started_at > 600:
                yield ": timeout\n\n"
                return
            from fastapi.concurrency import run_in_threadpool

            def read():
                with ORMSession(engine()) as session:
                    pair = session.execute(query).one_or_none()
                    if pair is None:
                        return None
                    return pair

            pair = await run_in_threadpool(read)
            if pair is None:
                yield 'event: gone\ndata: {"schema_version":1}\n\n'
                return
            record, row = pair
            for event in row.events:
                if event["sequence"] <= last_seen:
                    continue
                last_seen = event["sequence"]
                envelope = {
                    "schema_version": 1,
                    "event_id": str(uuid4()),
                    "resource_id": str(recording_id),
                    "run_id": str(row.run_id),
                    "sequence": event["sequence"],
                    "type": STAGE_TYPES.get(event["stage"], "activity." + event["stage"]),
                    "occurred_at": event["at"],
                    "payload": {"stage": event["stage"], "attempt": event["attempt"]},
                }
                yield f"event: activity\ndata: {json.dumps(envelope)}\n\n"
            if record.status in ("ready", "failed", "cancelled", "upload_failed"):
                terminal_seen = True
                envelope = {
                    "schema_version": 1,
                    "event_id": str(uuid4()),
                    "resource_id": str(recording_id),
                    "run_id": str(row.run_id),
                    "sequence": row.sequence,
                    "type": STAGE_TYPES.get(record.status, "processing." + record.status),
                    "occurred_at": now().isoformat(),
                    "payload": {"status": record.status, "error_code": record.error_code},
                }
                yield f"event: activity\ndata: {json.dumps(envelope)}\n\n"
                return
            # Poll faster while processing is likely to advance, slower while
            # the queue waits: several open tabs must not multiply load.
            await asyncio.sleep(1.2 if asyncio.get_running_loop().time() - started_at < 30 else 4.0)

    return StreamingResponse(
        stream(),
        media_type="text/event-stream",
        headers={"X-Accel-Buffering": "no", "Cache-Control": "no-store"},
    )
