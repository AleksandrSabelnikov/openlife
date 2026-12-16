from datetime import UTC, date, datetime
from uuid import UUID, uuid4

from pgvector.sqlalchemy import Vector
from sqlalchemy import (
    BigInteger,
    Boolean,
    Computed,
    Date,
    DateTime,
    Float,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    Uuid,
)
from sqlalchemy.dialects.postgresql import JSONB, TSVECTOR
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


def now():
    return datetime.now(UTC)


class Base(DeclarativeBase):
    pass


class User(Base):
    __tablename__ = "users"
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    email: Mapped[str] = mapped_column(String(254), unique=True)
    password_hash: Mapped[str] = mapped_column(Text)
    name: Mapped[str | None] = mapped_column(String(80))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    # Operator privileges are assigned from the server console.
    is_admin: Mapped[bool] = mapped_column(Boolean, default=False)
    blocked: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    onboarding: Mapped[int] = mapped_column(Integer, default=0)
    email_verified: Mapped[bool] = mapped_column(Boolean, default=True)


class Login(Base):
    __tablename__ = "logins"
    token_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    user_agent: Mapped[str | None] = mapped_column(String(200))


class Consent(Base):
    __tablename__ = "consents"
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    accepted: Mapped[bool] = mapped_column(Boolean, default=False)
    version: Mapped[str] = mapped_column(String(32))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class RetentionPolicy(Base):
    __tablename__ = "retention_policies"
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    days: Mapped[int] = mapped_column(Integer)


class Recording(Base):
    __tablename__ = "recordings"
    __table_args__ = (
        UniqueConstraint("user_id", "request_key"),
        UniqueConstraint("id", "user_id"),
        Index("ix_recording_schedule", "status", "next_run_at"),
        Index("ix_recording_digest", "user_id", "sha256", "status"),
    )
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    request_key: Mapped[str] = mapped_column(String(120))
    sha256: Mapped[str] = mapped_column(String(64))
    size_bytes: Mapped[int] = mapped_column(BigInteger)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, index=True)
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    status: Mapped[str] = mapped_column(String(20), default="queued")
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    next_run_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    error_code: Mapped[str | None] = mapped_column(String(40))
    # Measured after FFmpeg normalization; null until processed.
    duration_seconds: Mapped[int | None] = mapped_column(Integer)
    title: Mapped[str | None] = mapped_column(String(120))
    media_format: Mapped[str | None] = mapped_column(String(32))

    @property
    def object_key(self) -> str:
        return f"recordings/{self.user_id}/{self.id}"


class RecordingReuse(Base):
    __tablename__ = "recording_reuse"
    __table_args__ = (
        ForeignKeyConstraint(
            ["recording_id", "user_id"], ["recordings.id", "recordings.user_id"], ondelete="CASCADE"
        ),
    )
    user_id: Mapped[UUID] = mapped_column(Uuid, primary_key=True)
    request_key: Mapped[str] = mapped_column(String(120), primary_key=True)
    recording_id: Mapped[UUID] = mapped_column(Uuid, index=True)
    meeting_digest: Mapped[str | None] = mapped_column(String(64))


class RecordingActivity(Base):
    __tablename__ = "recording_activity"
    recording_id: Mapped[UUID] = mapped_column(
        ForeignKey("recordings.id", ondelete="CASCADE"), primary_key=True
    )
    run_id: Mapped[UUID] = mapped_column(Uuid)
    generation: Mapped[int] = mapped_column(Integer)
    sequence: Mapped[int] = mapped_column(BigInteger)
    attempt: Mapped[int] = mapped_column(Integer)
    cancel_requested: Mapped[bool] = mapped_column(Boolean)
    events: Mapped[list[dict]] = mapped_column(JSONB)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class RecordingRetry(Base):
    __tablename__ = "recording_retries"
    __table_args__ = (UniqueConstraint("recording_id", "previous_run_id"),)
    recording_id: Mapped[UUID] = mapped_column(
        ForeignKey("recordings.id", ondelete="CASCADE"), primary_key=True
    )
    command_id: Mapped[UUID] = mapped_column(Uuid, primary_key=True)
    previous_run_id: Mapped[UUID] = mapped_column(Uuid)
    # Immutable, content-free acknowledgement. Replays never enqueue more work.
    snapshot: Mapped[dict] = mapped_column(JSONB)


class ObjectDeletion(Base):
    __tablename__ = "object_deletions"
    object_key: Mapped[str] = mapped_column(String(160), primary_key=True)
    storage_owner: Mapped[UUID | None] = mapped_column(Uuid)
    storage_bytes: Mapped[int] = mapped_column(BigInteger, server_default="0")
    next_run_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, index=True)


class Transcript(Base):
    __tablename__ = "transcripts"
    __table_args__ = (
        ForeignKeyConstraint(
            ["recording_id", "user_id"], ["recordings.id", "recordings.user_id"], ondelete="CASCADE"
        ),
    )
    recording_id: Mapped[UUID] = mapped_column(Uuid, primary_key=True)
    user_id: Mapped[UUID] = mapped_column(Uuid, primary_key=True)
    language: Mapped[str] = mapped_column(String(24))
    provider: Mapped[str] = mapped_column(String(160))


class TranscriptSegment(Base):
    __tablename__ = "transcript_segments"
    __table_args__ = (
        ForeignKeyConstraint(
            ["recording_id", "user_id"],
            ["transcripts.recording_id", "transcripts.user_id"],
            ondelete="CASCADE",
        ),
        UniqueConstraint("id", "user_id"),
        UniqueConstraint("recording_id", "position"),
        Index("ix_transcript_segments_tsv", "tsv", postgresql_using="gin"),
    )
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    user_id: Mapped[UUID] = mapped_column(Uuid, index=True)
    recording_id: Mapped[UUID] = mapped_column(Uuid)
    position: Mapped[int] = mapped_column(Integer)
    start: Mapped[float] = mapped_column(Float)
    end: Mapped[float] = mapped_column(Float)
    text: Mapped[str] = mapped_column(Text)
    speaker: Mapped[str | None] = mapped_column(String(80))
    tsv: Mapped[str] = mapped_column(TSVECTOR, Computed("to_tsvector('simple', text)"))


def segment_fk():
    return ForeignKeyConstraint(
        ["segment_id", "user_id"],
        ["transcript_segments.id", "transcript_segments.user_id"],
        ondelete="CASCADE",
    )


class Event(Base):
    __tablename__ = "events"
    __table_args__ = (segment_fk(),)
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    user_id: Mapped[UUID] = mapped_column(Uuid, index=True)
    segment_id: Mapped[UUID] = mapped_column(Uuid, unique=True)
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    description: Mapped[str] = mapped_column(Text)
    evidence: Mapped[str] = mapped_column(String(32), default="reported_speech")


class Memory(Base):
    __tablename__ = "memories"
    __table_args__ = (
        segment_fk(),
        UniqueConstraint("id", "user_id"),
        UniqueConstraint("id", "segment_id", "user_id"),
    )
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    user_id: Mapped[UUID] = mapped_column(Uuid, index=True)
    segment_id: Mapped[UUID] = mapped_column(Uuid, unique=True)
    observed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    summary: Mapped[str] = mapped_column(Text)
    evidence: Mapped[str] = mapped_column(String(32), default="asr_excerpt")
    embedding_model: Mapped[str] = mapped_column(String(256))
    # Dimensionless column (migration 0008): the vector's dimension is
    # provider-specific and rows are always filtered by embedding_model.
    embedding: Mapped[list[float] | None] = mapped_column(
        Vector(), comment="dimensionless; dimension comes from memories.embedding_model"
    )


class MemorySource(Base):
    __tablename__ = "memory_sources"
    __table_args__ = (
        segment_fk(),
        ForeignKeyConstraint(
            ["memory_id", "segment_id", "user_id"],
            ["memories.id", "memories.segment_id", "memories.user_id"],
            ondelete="CASCADE",
        ),
    )
    memory_id: Mapped[UUID] = mapped_column(Uuid, primary_key=True)
    segment_id: Mapped[UUID] = mapped_column(Uuid)
    user_id: Mapped[UUID] = mapped_column(Uuid)


class Task(Base):
    __tablename__ = "tasks"
    __table_args__ = (segment_fk(), Index("ix_tasks_tsv", "tsv", postgresql_using="gin"))
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    user_id: Mapped[UUID] = mapped_column(Uuid, index=True)
    segment_id: Mapped[UUID | None] = mapped_column(Uuid, unique=True)
    origin: Mapped[str] = mapped_column(String(16), default="transcript")
    description: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(24), default="suggested")
    deadline: Mapped[date | None] = mapped_column(Date)
    assignee: Mapped[str | None] = mapped_column(String(201))
    meeting_assignee_id: Mapped[UUID | None] = mapped_column(Uuid)
    priority: Mapped[str] = mapped_column(String(8), default="normal")
    tsv: Mapped[str] = mapped_column(TSVECTOR, Computed("to_tsvector('simple', description)"))


class Entity(Base):
    __tablename__ = "entities"
    __table_args__ = (segment_fk(), UniqueConstraint("segment_id", "kind", "label"))
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    user_id: Mapped[UUID] = mapped_column(Uuid, index=True)
    segment_id: Mapped[UUID] = mapped_column(Uuid)
    kind: Mapped[str] = mapped_column(String(32))
    label: Mapped[str] = mapped_column(Text)


class PasswordReset(Base):
    __tablename__ = "password_resets"
    token_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class EmailOtp(Base):
    """Six-digit e-mail code (registration confirmation / password reset)."""

    __tablename__ = "email_otps"
    __table_args__ = (Index("ix_email_otps_email_purpose", "email", "purpose"),)
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    email: Mapped[str] = mapped_column(String(254))
    purpose: Mapped[str] = mapped_column(String(16))
    code_hash: Mapped[str] = mapped_column(String(64))
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class ChatTurn(Base):
    __tablename__ = "chat_turns"
    __table_args__ = (Index("ix_chat_turns_user_time", "user_id", "created_at"),)
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    question: Mapped[str] = mapped_column(Text)
    thread_id: Mapped[UUID | None] = mapped_column(Uuid)
    context: Mapped[dict | None] = mapped_column(JSONB)
    kind: Mapped[str] = mapped_column(String(24))
    mode: Mapped[str] = mapped_column(String(16))
    claims: Mapped[list[dict]] = mapped_column(JSONB)
    usage: Mapped[dict | None] = mapped_column(JSONB)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class ModelKey(Base):
    __tablename__ = "model_keys"
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    provider: Mapped[str] = mapped_column(String(16), primary_key=True)
    active: Mapped[bool]
    analysis: Mapped[str | None] = mapped_column(String(256))
    speech_models: Mapped[list[str]] = mapped_column(JSONB)
    encrypted: Mapped[bytes]
    models: Mapped[list[str]] = mapped_column(JSONB)


class ReminderPause(Base):
    __tablename__ = "reminder_pauses"
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    kind: Mapped[str] = mapped_column(String(12), primary_key=True)
    source_id: Mapped[UUID] = mapped_column(primary_key=True)
    until: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)


class PersonalNote(Base):
    __tablename__ = "personal_notes"
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(16))
    text: Mapped[str] = mapped_column(String(500))
    topic: Mapped[str] = mapped_column(String(100))
    archived: Mapped[bool] = mapped_column(default=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)


class CalendarEvent(Base):
    __tablename__ = "calendar_events"
    __table_args__ = (Index("ix_calendar_owner_start", "user_id", "starts"),)
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    title: Mapped[str] = mapped_column(String(200))
    starts: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    connection: Mapped[str | None] = mapped_column(String(64))


class Notification(Base):
    __tablename__ = "notifications"
    __table_args__ = (Index("ix_notifications_user_time", "user_id", "created_at"),)
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    kind: Mapped[str] = mapped_column(String(40))
    payload: Mapped[dict] = mapped_column(JSONB)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    read_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class Webhook(Base):
    __tablename__ = "webhooks"
    __table_args__ = (Index("ix_webhooks_user", "user_id"),)
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    url: Mapped[str] = mapped_column(String(500))
    events: Mapped[str] = mapped_column(String(160))
    secret: Mapped[str] = mapped_column(String(64))
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class ConversationMark(Base):
    __tablename__ = "conversation_marks"
    __table_args__ = (
        ForeignKeyConstraint(
            ["recording_id", "user_id"], ["recordings.id", "recordings.user_id"], ondelete="CASCADE"
        ),
        UniqueConstraint("recording_id", "user_id", "start"),
    )
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    recording_id: Mapped[UUID] = mapped_column(Uuid)
    user_id: Mapped[UUID] = mapped_column(Uuid)
    start: Mapped[float] = mapped_column(Float)
    end: Mapped[float] = mapped_column(Float)
    label: Mapped[str | None] = mapped_column(String(120))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class Bookmark(Base):
    __tablename__ = "bookmarks"
    __table_args__ = (
        ForeignKeyConstraint(
            ["recording_id", "user_id"], ["recordings.id", "recordings.user_id"], ondelete="CASCADE"
        ),
    )
    user_id: Mapped[UUID] = mapped_column(Uuid, primary_key=True)
    recording_id: Mapped[UUID] = mapped_column(Uuid, primary_key=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
