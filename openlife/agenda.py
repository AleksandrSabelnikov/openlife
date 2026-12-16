"""Timed calendar events: no credentials, attendee addresses or remote calendar URLs."""

from datetime import timedelta
from uuid import UUID, uuid4

from fastapi import APIRouter, HTTPException
from pydantic import AwareDatetime, BaseModel, Field
from sqlalchemy import delete, select

from .auth import DB, Owner
from .connections import directory
from .models import CalendarEvent, Notification, now
from .privacy import can_process, lock_user

router = APIRouter(prefix="/calendar")


class Appointment(BaseModel):
    title: str = Field(min_length=1, max_length=200, pattern=r"\S")
    starts: AwareDatetime
    connection: str | None = Field(None, pattern="^[a-f0-9]{64}$")


class Import(BaseModel):
    events: list[Appointment] = Field(min_length=1, max_length=100)


def clear_calendar(db, user):
    db.execute(delete(CalendarEvent).where(CalendarEvent.user_id == user))
    db.execute(
        delete(Notification).where(Notification.user_id == user, Notification.kind == "calendar.upcoming")
    )


def upcoming(db, user, limit=500):
    if not can_process(db, user):
        return []
    events = db.scalars(
        select(CalendarEvent)
        .where(CalendarEvent.user_id == user, CalendarEvent.starts >= now() - timedelta(minutes=30))
        .order_by(CalendarEvent.starts)
        .limit(limit)
    ).all()
    if not events:
        return []
    groups = directory(db, user)
    result = []
    for event in events:
        group = groups.get(event.connection)
        if not event.connection:
            matches = [
                g
                for g in groups.values()
                if len(g["name"]) >= 4 and g["name"].casefold() in event.title.casefold()
            ]
            if len(matches) == 1:
                group = matches[0]
        result.append(
            dict(
                id=event.id,
                title=event.title,
                starts=event.starts,
                link={k: group[k] for k in ("kind", "name", "id")} if group else None,
            )
        )
    return result


@router.get("")
def agenda(user: Owner, session: DB):
    return upcoming(session, user)


@router.post("")
def add_events(body: Import, user: Owner, session: DB):
    lock_user(session, user)
    if not can_process(session, user):
        raise HTTPException(403, "processing_consent_required")
    stamp = now()
    groups = directory(session, user) if any(e.connection for e in body.events) else {}
    existing = {
        (e.starts, e.title)
        for e in session.scalars(
            select(CalendarEvent).where(CalendarEvent.user_id == user, CalendarEvent.starts >= stamp)
        )
    }
    for item in body.events:
        key = (item.starts, item.title.strip())
        if item.connection and item.connection not in groups:
            raise HTTPException(404, "not_found")
        if not stamp < item.starts <= stamp + timedelta(days=366):
            raise HTTPException(422, "invalid_event_date")
        if key in existing:
            continue
        if len(existing) >= 500:
            raise HTTPException(409, "calendar_full")
        existing.add(key)
        ident = uuid4()
        session.add(
            CalendarEvent(
                id=ident, user_id=user, title=key[1], starts=item.starts, connection=item.connection
            )
        )
        session.add(
            Notification(
                user_id=user,
                kind="calendar.upcoming",
                payload={"event": str(ident)},
                created_at=max(stamp, item.starts - timedelta(minutes=10)),
            )
        )
    session.commit()
    return upcoming(session, user)


@router.delete("/{event_id}", status_code=204)
def remove_event(event_id: UUID, user: Owner, session: DB):
    lock_user(session, user)
    if not session.execute(
        delete(CalendarEvent).where(CalendarEvent.user_id == user, CalendarEvent.id == event_id)
    ).rowcount:
        raise HTTPException(404, "not_found")
    session.execute(
        delete(Notification).where(
            Notification.user_id == user,
            Notification.kind == "calendar.upcoming",
            Notification.payload["event"].astext == str(event_id),
        )
    )
    session.commit()
