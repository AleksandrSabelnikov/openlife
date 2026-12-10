from datetime import datetime
from uuid import UUID, uuid4

from sqlalchemy import Boolean, DateTime, ForeignKey, ForeignKeyConstraint, Integer, String, Uuid
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from ..models import Base, now


class Meeting(Base):
    __tablename__ = "meeting_workspaces"
    __table_args__ = (
        ForeignKeyConstraint(
            ["recording_id", "user_id"], ["recordings.id", "recordings.user_id"], ondelete="CASCADE"
        ),
    )
    recording_id: Mapped[UUID] = mapped_column(Uuid, primary_key=True)
    user_id: Mapped[UUID] = mapped_column(Uuid, index=True)
    info: Mapped[dict] = mapped_column(JSONB)
    edits: Mapped[dict] = mapped_column(JSONB, default=dict)
    protocol: Mapped[dict] = mapped_column(JSONB, default=dict)
    version: Mapped[int] = mapped_column(Integer, default=1)
    archived: Mapped[bool] = mapped_column(Boolean, default=False)


class MeetingChange(Base):
    __tablename__ = "meeting_changes"
    recording_id: Mapped[UUID] = mapped_column(
        ForeignKey("meeting_workspaces.recording_id", ondelete="CASCADE"), primary_key=True
    )
    version: Mapped[int] = mapped_column(Integer, primary_key=True)
    operation: Mapped[str] = mapped_column(String(32))
    changed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    delta: Mapped[dict] = mapped_column(JSONB)


class MeetingTemplate(Base):
    __tablename__ = "meeting_templates"
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    spec: Mapped[dict] = mapped_column(JSONB)
