from datetime import datetime
from uuid import UUID, uuid4

from sqlalchemy import (
    Boolean,
    Computed,
    DateTime,
    Float,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
    LargeBinary,
    String,
    Text,
    UniqueConstraint,
    Uuid,
)
from sqlalchemy.dialects.postgresql import TSVECTOR
from sqlalchemy.orm import Mapped, mapped_column

from .models import Base, now, segment_fk


class CaptureDevice(Base):
    """A user-named authenticated client session, not a radio/hardware identity."""

    __tablename__ = "capture_devices"
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    login_hash: Mapped[str] = mapped_column(ForeignKey("logins.token_hash", ondelete="CASCADE"), unique=True)
    label: Mapped[str] = mapped_column(String(80))
    platform: Mapped[str] = mapped_column(String(16))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


def recording_fk():
    return ForeignKeyConstraint(
        ["recording_id", "user_id"], ["recordings.id", "recordings.user_id"], ondelete="CASCADE"
    )


class VoiceProfile(Base):
    __tablename__ = "voice_profiles"
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    model: Mapped[str] = mapped_column(String(64))
    signature: Mapped[bytes] = mapped_column(LargeBinary)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class Speaker(Base):
    __tablename__ = "speakers"
    __table_args__ = (recording_fk(),)
    recording_id: Mapped[UUID] = mapped_column(Uuid, primary_key=True)
    user_id: Mapped[UUID] = mapped_column(Uuid, primary_key=True)
    label: Mapped[str] = mapped_column(String(80), primary_key=True)
    display_name: Mapped[str | None] = mapped_column(String(80))
    owner_hint: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")


class SpeakerTurn(Base):
    __tablename__ = "speaker_turns"
    __table_args__ = (
        ForeignKeyConstraint(
            ["recording_id", "user_id", "label"],
            ["speakers.recording_id", "speakers.user_id", "speakers.label"],
            ondelete="CASCADE",
        ),
        Index("ix_speaker_turn_record", "recording_id", "user_id", "start"),
    )
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    recording_id: Mapped[UUID] = mapped_column(Uuid)
    user_id: Mapped[UUID] = mapped_column(Uuid)
    label: Mapped[str] = mapped_column(String(80))
    start: Mapped[float] = mapped_column(Float)
    end: Mapped[float] = mapped_column(Float)


class Insight(Base):
    __tablename__ = "insights"
    __table_args__ = (
        segment_fk(),
        UniqueConstraint("id", "user_id"),
        UniqueConstraint("user_id", "segment_id", "kind", "fingerprint"),
        Index("ix_insight_owner_time", "user_id", "observed_at"),
        Index("ix_insights_tsv", "tsv", postgresql_using="gin"),
    )
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    user_id: Mapped[UUID] = mapped_column(Uuid)
    segment_id: Mapped[UUID] = mapped_column(Uuid, index=True)
    observed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    kind: Mapped[str] = mapped_column(String(24))
    family: Mapped[str] = mapped_column(String(16))
    value: Mapped[str] = mapped_column(Text)
    version: Mapped[int] = mapped_column(Integer, default=1)
    fingerprint: Mapped[str] = mapped_column(String(64))
    polarity: Mapped[str] = mapped_column(String(16))
    evidence: Mapped[str] = mapped_column(String(24), default="reported_speech")
    tsv: Mapped[str] = mapped_column(TSVECTOR, Computed("to_tsvector('simple', value)"))


class InsightRevision(Base):
    __tablename__ = "insight_revisions"
    __table_args__ = (
        ForeignKeyConstraint(
            ["insight_id", "user_id"],
            ["insights.id", "insights.user_id"],
            ondelete="CASCADE",
        ),
    )
    insight_id: Mapped[UUID] = mapped_column(Uuid, primary_key=True)
    version: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[UUID] = mapped_column(Uuid)
    value: Mapped[str] = mapped_column(Text)
    evidence: Mapped[str] = mapped_column(String(24))
    replaced_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class ChatConsent(Base):
    __tablename__ = "chat_consents"
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    scope: Mapped[str] = mapped_column(String(64))
    auto_protocol: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class AccessGrant(Base):
    __tablename__ = "access_grants"
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    digest: Mapped[str] = mapped_column(String(64), unique=True)
    scopes: Mapped[str] = mapped_column(String(160))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    revoked: Mapped[bool] = mapped_column(Boolean, default=False)


class RemoteASRConsent(Base):
    __tablename__ = "remote_asr_consents"
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    scope: Mapped[str] = mapped_column(String(64))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
