"""Personal notes are explicit user input, never a source of transcript quotes."""

from typing import Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func, select

from .auth import DB, Owner
from .models import PersonalNote
from .privacy import can_process, lock_user

router = APIRouter(prefix="/personal")


class Note(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    kind: Literal["goal", "habit", "preference"]
    text: str = Field(min_length=1, max_length=500)
    topic: str = Field(default="", max_length=100)
    archived: bool = False


def notes(session, user, *, active=False):
    query = select(PersonalNote).where(PersonalNote.user_id == user)
    if active:
        query = query.where(PersonalNote.archived.is_(False))
    return [
        dict(id=row.id, kind=row.kind, text=row.text, topic=row.topic, archived=row.archived)
        for row in session.scalars(query.order_by(PersonalNote.updated_at.desc(), PersonalNote.id))
    ]


@router.get("")
def profile(user: Owner, session: DB):
    enabled = can_process(session, user)
    return {"enabled": enabled, "items": notes(session, user) if enabled else []}


def editable(session, user, note_id=None):
    lock_user(session, user)
    if not can_process(session, user):
        raise HTTPException(403, "processing_consent_required")
    if note_id is None:
        count = session.scalar(
            select(func.count()).select_from(PersonalNote).where(PersonalNote.user_id == user)
        )
        if count >= 200:
            raise HTTPException(409, "personal_notes_full")
        return PersonalNote(user_id=user)
    row = session.scalar(select(PersonalNote).where(PersonalNote.user_id == user, PersonalNote.id == note_id))
    if row is None:
        raise HTTPException(404, "not_found")
    return row


@router.post("")
@router.put("/{note_id}")
def save(body: Note, user: Owner, session: DB, note_id: UUID | None = None):
    row = editable(session, user, note_id)
    row.kind, row.text, row.topic, row.archived = body.kind, body.text, body.topic, body.archived
    session.add(row)
    session.commit()
    return profile(user, session)


@router.delete("/{note_id}")
def remove(note_id: UUID, user: Owner, session: DB):
    session.delete(editable(session, user, note_id))
    session.commit()
    return profile(user, session)
