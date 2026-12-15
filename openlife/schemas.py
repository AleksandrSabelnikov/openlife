from datetime import date, datetime
from typing import Literal
from uuid import UUID

from pydantic import AliasChoices, AwareDatetime, BaseModel, ConfigDict, Field, model_validator


class PublicAccess(BaseModel):
    registration: bool
    recovery: bool
    local_accounts: bool
    contact: str | None


class Credentials(BaseModel):
    # Existing clients send email. Local logins occupy a disjoint namespace without @.
    email: str = Field(
        validation_alias=AliasChoices("email", "username"),
        max_length=254,
        pattern=r"^(?:[a-zA-Zа-яА-ЯёЁ0-9][a-zA-Zа-яА-ЯёЁ0-9_-]{2,31}|[^\s@]+@[^\s@]+\.[^\s@]+)$",
    )
    password: str = Field(min_length=8, max_length=256)
    # Optional display name for registration; ignored on the login path.
    name: str | None = Field(default=None, max_length=80)
    # E-mail confirmation code; required at registration when SMTP is configured.
    email_otp: str | None = Field(default=None, min_length=6, max_length=6, pattern=r"^\d{6}$")


class OtpRequest(BaseModel):
    email: str = Field(max_length=254, pattern=r"^[^\s@]+@[^\s@]+\.[^\s@]+$")
    purpose: Literal["register", "reset"]


class Token(BaseModel):
    access_token: str
    token_type: Literal["bearer"] = "bearer"


class Preferences(BaseModel):
    accepted: bool
    policy_version: str
    retention_days: int
    external_embeddings: bool


class ConsentUpdate(BaseModel):
    accepted: bool
    policy_version: str


class RetentionUpdate(BaseModel):
    days: int = Field(ge=1, le=3650)


class Row(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID


class RecordingView(Row):
    title: str | None = None
    duration_seconds: int | None = None
    status: str
    error_code: str | None
    size_bytes: int
    created_at: datetime
    recorded_at: datetime


ActivityStage = Literal[
    "queued",
    "normalizing",
    "transcribing",
    "diarizing",
    "extracting",
    "embedding",
    "structuring_protocol",
    "saving",
]


class ActivityEvent(BaseModel):
    """Observed work. Attempt zero is the initial queue; a requeue carries the attempt that ended."""

    sequence: int
    stage: ActivityStage
    at: AwareDatetime
    attempt: int


class ActivitySnapshot(BaseModel):
    """Compare (generation, sequence). Cancel requests and outcomes advance sequence without a phase
    event. Only record.status declares the outcome. Optional work that didn't run has no phase event.
    """

    record: RecordingView
    run_id: UUID
    generation: int
    sequence: int
    cancel_requested: bool
    events: list[ActivityEvent]


class RunCommand(BaseModel):
    model_config = ConfigDict(extra="forbid")
    run_id: UUID


class RetryCommand(RunCommand):
    command_id: UUID


class SegmentView(Row):
    start: float
    end: float
    text: str
    speaker: str | None


class TranscriptView(BaseModel):
    recording_id: UUID
    language: str
    provider: str
    segments: list[SegmentView]


class Source(BaseModel):
    recording_id: UUID
    segment_id: UUID
    start: float
    end: float
    quote: str


class EventView(Row):
    occurred_at: datetime
    description: str
    evidence: str
    source: Source


class MemoryView(Row):
    observed_at: datetime
    summary: str
    evidence: str
    source: Source


class TaskView(Row):
    description: str
    status: str
    origin: str = "transcript"
    source: Source | None = None
    deadline: date | None = None
    assignee: str | None = None
    priority: str = "normal"


class TaskUpdate(BaseModel):
    status: Literal["suggested", "accepted", "done", "dismissed", "in_progress", "cancelled"] | None = None
    description: str | None = Field(default=None, min_length=1, max_length=600, pattern=r"\S")
    deadline: date | None = None
    assignee: str | None = Field(default=None, min_length=1, max_length=80, pattern=r"\S")
    priority: Literal["low", "normal", "high"] | None = None

    @model_validator(mode="after")
    def require_edit(self):
        if not self.model_fields_set or any(getattr(self, name) is None for name in self.model_fields_set):
            raise ValueError("expected a description and/or a status")
        return self


class TaskCreate(BaseModel):
    description: str = Field(min_length=1, max_length=600, pattern=r"\S")
    deadline: date | None = None
    assignee: str | None = Field(default=None, min_length=1, max_length=80, pattern=r"\S")
    priority: Literal["low", "normal", "high"] = "normal"


class MemoryUpdate(BaseModel):
    summary: str = Field(min_length=1, max_length=2000, pattern=r"\S")


class SearchQuery(BaseModel):
    query: str = Field(min_length=1, max_length=500, pattern=r"\S")
    since: AwareDatetime | None = None
    until: AwareDatetime | None = None
    limit: int = Field(5, ge=1, le=25)
    # Restrict retrieval to one conversation (chat mode "one conversation").
    recording_id: UUID | None = None


class Answer(BaseModel):
    kind: Literal["asr_excerpts", "no_matching_sources"]
    citations: list[Source]
