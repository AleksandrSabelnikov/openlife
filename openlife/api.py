import hashlib
import time
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, FastAPI, Header, HTTPException, Query, Request, Response
from fastapi.concurrency import run_in_threadpool
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import AwareDatetime
from redis import Redis
from sqlalchemy import delete, func, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from . import free, mail, otp, storage
from .agenda import clear_calendar
from .api_account import router as account_router
from .api_activity import IdempotencyKey
from .api_activity import router as activity_router
from .api_product import router as product_router
from .api_v2 import router as v2
from .auth import DB, LoginSession, Owner, issue, passwords, verify
from .config import settings
from .db import engine
from .free_api import router as free_router
from .ingestion import ingest
from .mcp import router as mcp_router
from .media import router as media_router
from .models import (
    ChatTurn,
    Consent,
    Entity,
    Event,
    Memory,
    PersonalNote,
    Recording,
    ReminderPause,
    RetentionPolicy,
    Task,
    Transcript,
    TranscriptSegment,
    User,
    now,
)
from .models_gateway import embedding_provider, vectors
from .models_v2 import AccessGrant, ChatConsent, Insight, RemoteASRConsent, VoiceProfile
from .privacy import can_process, lock_user, policy_version, purge
from .schemas import (
    Answer,
    ConsentUpdate,
    Credentials,
    EventView,
    MemoryUpdate,
    MemoryView,
    Preferences,
    PublicAccess,
    RecordingView,
    RetentionUpdate,
    SearchQuery,
    SegmentView,
    Source,
    TaskCreate,
    TaskUpdate,
    TaskView,
    Token,
    TranscriptView,
)
from .technical import log

app = FastAPI(title="OpenLife", version="0.7.0", docs_url=None, redoc_url=None)
app.add_middleware(free.OperationContext)
api = APIRouter(prefix="/api/v1")
PageSize = Annotated[int, Query(ge=1, le=100)]
Offset = Annotated[int, Query(ge=0, le=100_000)]


@app.middleware("http")
async def technical_logging(request: Request, call_next):
    start = time.monotonic()
    try:
        response = await call_next(request)
    except Exception:  # noqa: BLE001 - never expose exception payloads at the HTTP boundary
        response = JSONResponse({"detail": "internal_error"}, status_code=500)
    response.headers["Cache-Control"] = "no-store"
    log("http_request", status=response.status_code, duration_ms=round((time.monotonic() - start) * 1000))
    return response


@app.exception_handler(RequestValidationError)
async def invalid_request(_request: Request, _exc: RequestValidationError):
    return JSONResponse({"detail": "invalid_request"}, status_code=422)


@app.get("/healthz")
def health():
    return {"status": "alive"}


@app.get("/readyz")
def ready(session: DB):
    cfg = settings()
    try:
        if not session.scalar(text("SELECT version_num FROM alembic_version")):
            raise RuntimeError
        if not cfg.desktop_dir:
            with Redis.from_url(
                cfg.redis_url.get_secret_value(), socket_timeout=2, socket_connect_timeout=2
            ) as redis:
                if not redis.ping():
                    raise RuntimeError
        storage.s3().head_bucket(Bucket=cfg.s3_bucket)
    except Exception:  # noqa: BLE001 - multiple dependency SDKs, one public code
        raise HTTPException(503, "dependencies_unavailable") from None
    return {"status": "ready"}


@app.get("/metrics")
def metrics(session: DB) -> Response:
    """Operator metrics in Prometheus text format, read from the database.

    No cross-process state and no personal data: counts and totals only.
    Scrape directly on the internal API network. The web proxy blocks this route.
    """
    lines = [
        "# HELP openlife_recordings Recordings by processing status.",
        "# TYPE openlife_recordings gauge",
    ]
    for status, count in session.execute(select(Recording.status, func.count()).group_by(Recording.status)):
        lines.append(f'openlife_recordings{{status="{status}"}} {count}')
    for name, value in (
        ("users", session.scalar(select(func.count()).select_from(User))),
        ("memories", session.scalar(select(func.count()).select_from(Memory))),
        ("chat_calls", session.scalar(select(func.count()).select_from(ChatTurn))),
        (
            "storage_bytes",
            session.scalar(select(func.coalesce(func.sum(Recording.size_bytes), 0))),
        ),
        (
            "audio_seconds",
            session.scalar(select(func.coalesce(func.sum(Recording.duration_seconds), 0))),
        ),
    ):
        lines += [
            f"# HELP openlife_{name} Total {name}.",
            f"# TYPE openlife_{name} gauge",
            f"openlife_{name} {value or 0}",
        ]
    return Response("\n".join(lines) + "\n", media_type="text/plain; version=0.0.4; charset=utf-8")


@api.get("/public/access")
def public_access(session: DB) -> PublicAccess:
    """Expose only the actions available to anonymous visitors."""
    cfg = settings()
    email_codes = mail.configured() or cfg.test_auth
    local_accounts = cfg.deployment_mode == "community" and not email_codes
    return PublicAccess(
        registration=(local_accounts or email_codes) and free.controls(session)["registration"],
        local_accounts=local_accounts,
        recovery=email_codes,
        contact=cfg.public_contact,
    )


@api.post("/auth/register", status_code=201)
def register(body: Credentials, session: DB) -> Token:
    access = public_access(session)
    if not access.registration:
        raise HTTPException(403, "registration_disabled")
    if access.local_accounts:
        if "@" in body.email or body.email_otp is not None:
            raise HTTPException(422, "invalid_username")
    elif "@" not in body.email:
        raise HTTPException(422, "email_required")
    if mail.configured() and body.email_otp is None:
        raise HTTPException(409, "otp_required")
    if body.email_otp is not None:
        try:
            otp.verify(session, body.email, "register", body.email_otp)
        except HTTPException:
            # Persist failed attempts and invalidated codes, then reject.
            session.commit()
            raise
    user = User(
        email=body.email.casefold(),
        password_hash=passwords.hash(body.password),
        name=body.name,
        is_admin=False,
        email_verified=not access.local_accounts,
    )
    session.add(user)
    try:
        session.flush()
        session.add_all(
            [
                Consent(user_id=user.id, version=policy_version()),
                RetentionPolicy(user_id=user.id, days=settings().default_retention_days),
            ]
        )
        token = issue(session, user.id)
        session.commit()
    except IntegrityError:
        raise HTTPException(409, "registration_conflict") from None
    return Token(access_token=token)


@api.post("/auth/login")
def login(body: Credentials, session: DB) -> Token:
    token = issue(session, verify(session, body.email, body.password).id)
    session.commit()
    return Token(access_token=token)


@api.post("/auth/logout", status_code=204)
def logout(current: LoginSession, session: DB):
    session.delete(current)
    session.commit()
    return Response(status_code=204)


@api.get("/settings/privacy")
def preferences(user: Owner, session: DB) -> Preferences:
    consent = session.get(Consent, user)
    return Preferences(
        accepted=consent.accepted and consent.version == policy_version(),
        policy_version=policy_version(),
        retention_days=session.get(RetentionPolicy, user).days,
        external_embeddings=settings().embedding_provider == "compatible",
    )


@api.put("/settings/consent")
def set_consent(body: ConsentUpdate, user: Owner, session: DB) -> Preferences:
    if body.policy_version != policy_version():
        raise HTTPException(409, "consent_version_mismatch")
    lock_user(session, user)
    consent = session.get(Consent, user)
    consent.accepted, consent.version, consent.updated_at = body.accepted, policy_version(), now()
    if not body.accepted:
        clear_calendar(session, user)
        session.execute(delete(PersonalNote).where(PersonalNote.user_id == user))
        session.execute(delete(ReminderPause).where(ReminderPause.user_id == user))
        session.execute(delete(ChatTurn).where(ChatTurn.user_id == user))
        session.execute(delete(VoiceProfile).where(VoiceProfile.user_id == user))
        session.execute(delete(ChatConsent).where(ChatConsent.user_id == user))
        session.execute(delete(AccessGrant).where(AccessGrant.user_id == user))
        while purge(session, Recording.user_id == user):
            session.flush()
        session.execute(delete(RemoteASRConsent).where(RemoteASRConsent.user_id == user))
    session.commit()
    return preferences(user, session)


@api.put("/settings/retention")
def set_retention(body: RetentionUpdate, user: Owner, session: DB) -> Preferences:
    lock_user(session, user)
    session.get(RetentionPolicy, user).days = body.days
    session.commit()
    return preferences(user, session)


@api.post(
    "/recordings",
    status_code=202,
    responses={200: {"model": RecordingView, "description": "Existing ready recording reused"}},
    openapi_extra={
        "requestBody": {
            "required": True,
            "content": {
                "application/octet-stream": {
                    "schema": {"type": "string", "format": "binary"},
                }
            },
        },
    },
)
async def upload_recording(
    request: Request,
    response: Response,
    user: Owner,
    idempotency_key: IdempotencyKey,
    x_recorded_at: Annotated[AwareDatetime | None, Header()] = None,
    prefer: Annotated[str | None, Header()] = None,
) -> RecordingView:
    if request.headers.get("content-type") != "application/octet-stream":
        raise HTTPException(415, "expected_binary_audio_body")

    def consent_given():
        with Session(engine()) as session:
            return can_process(session, user)

    if not await run_in_threadpool(consent_given):
        raise HTTPException(403, "processing_consent_required")
    limit = settings().max_upload_bytes
    if request.headers.get("content-length", "").isdigit() and int(request.headers["content-length"]) > limit:
        raise HTTPException(413, "audio_too_large")
    size, digest = 0, hashlib.sha256()
    with TemporaryDirectory(prefix="openlife-upload-") as temp:
        path = Path(temp) / "input"
        with path.open("wb") as file:
            async for block in request.stream():
                size += len(block)
                if size > limit:
                    raise HTTPException(413, "audio_too_large")
                digest.update(block)
                await run_in_threadpool(file.write, block)
        if not size:
            raise HTTPException(422, "empty_audio")
        record, reused = await run_in_threadpool(
            ingest,
            user,
            idempotency_key,
            path,
            size,
            digest.hexdigest(),
            x_recorded_at,
            "return-existing" in {token.strip().lower() for token in (prefer or "").split(",")},
        )
        if reused:
            response.status_code = 200
            response.headers["Preference-Applied"] = "return-existing"
        return record


def owned(session, model, user, row_id):
    row = session.scalar(select(model).where(model.user_id == user, model.id == row_id))
    if row is None:
        raise HTTPException(404, "not_found")
    return row


@api.get("/recordings/limits")
def recording_limits(_user: Owner) -> dict[str, int]:
    cfg = settings()
    return {"max_upload_bytes": cfg.max_upload_bytes, "max_audio_seconds": cfg.max_audio_seconds}


@api.get("/recordings")
def recordings(user: Owner, session: DB, limit: PageSize = 50, offset: Offset = 0) -> list[RecordingView]:
    return session.scalars(
        select(Recording)
        .where(Recording.user_id == user)
        .order_by(Recording.created_at.desc(), Recording.id)
        .offset(offset)
        .limit(limit)
    ).all()


@api.get("/recordings/{recording_id}")
def recording(recording_id: UUID, user: Owner, session: DB) -> RecordingView:
    return owned(session, Recording, user, recording_id)


@api.delete("/recordings/{recording_id}", status_code=204)
def delete_recording(recording_id: UUID, user: Owner, session: DB):
    lock_user(session, user)
    if not purge(session, Recording.user_id == user, Recording.id == recording_id):
        raise HTTPException(404, "not_found")
    session.commit()
    return Response(status_code=204)


@api.get("/recordings/{recording_id}/transcript")
def transcript(recording_id: UUID, user: Owner, session: DB) -> TranscriptView:
    row = session.get(Transcript, (recording_id, user))
    if not row:
        raise HTTPException(404, "not_found")
    segments = session.scalars(
        select(TranscriptSegment)
        .where(TranscriptSegment.recording_id == recording_id, TranscriptSegment.user_id == user)
        .order_by(TranscriptSegment.position)
    )
    return TranscriptView(
        recording_id=recording_id,
        language=row.language,
        provider=row.provider,
        segments=[SegmentView.model_validate(item) for item in segments],
    )


def sourced(model, user):
    return (
        select(model, TranscriptSegment)
        .join(
            TranscriptSegment,
            (model.segment_id == TranscriptSegment.id) & (model.user_id == TranscriptSegment.user_id),
        )
        .where(model.user_id == user)
    )


def citation(segment):
    return Source(
        recording_id=segment.recording_id,
        segment_id=segment.id,
        start=segment.start,
        end=segment.end,
        quote=segment.text,
    )


def event_view(row, segment):
    return EventView(
        id=row.id,
        occurred_at=row.occurred_at,
        description=row.description,
        evidence=row.evidence,
        source=citation(segment),
    )


def memory_view(row, segment):
    return MemoryView(
        id=row.id,
        observed_at=row.observed_at,
        summary=row.summary,
        evidence=row.evidence,
        source=citation(segment),
    )


def task_view(row, segment):
    return TaskView(
        id=row.id,
        description=row.description,
        status=row.status,
        origin=row.origin,
        source=citation(segment) if segment is not None else None,
        deadline=row.deadline,
        assignee=row.assignee,
        priority=row.priority,
    )


def tasks_sourced(user):
    return (
        select(Task, TranscriptSegment)
        .outerjoin(
            TranscriptSegment,
            (Task.segment_id == TranscriptSegment.id) & (Task.user_id == TranscriptSegment.user_id),
        )
        .where(Task.user_id == user)
    )


def time_filter(statement, column, since, until):
    if since is not None and until is not None and since >= until:
        raise HTTPException(422, "invalid_time_range")
    if since is not None:
        statement = statement.where(column >= since)
    if until is not None:
        statement = statement.where(column < until)
    return statement


@api.get("/timeline")
def timeline(
    user: Owner,
    session: DB,
    limit: PageSize = 50,
    offset: Offset = 0,
    since: AwareDatetime | None = None,
    until: AwareDatetime | None = None,
) -> list[EventView]:
    stmt = time_filter(sourced(Event, user), Event.occurred_at, since, until)
    return [
        event_view(*pair)
        for pair in session.execute(
            stmt.order_by(Event.occurred_at.desc(), Event.id).offset(offset).limit(limit)
        )
    ]


@api.get("/memories")
def memories(
    user: Owner,
    session: DB,
    limit: PageSize = 50,
    offset: Offset = 0,
    since: AwareDatetime | None = None,
    until: AwareDatetime | None = None,
) -> list[MemoryView]:
    stmt = time_filter(sourced(Memory, user), Memory.observed_at, since, until)
    return [
        memory_view(*pair)
        for pair in session.execute(
            stmt.order_by(Memory.observed_at.desc(), Memory.id).offset(offset).limit(limit)
        )
    ]


def embedding_for(text_value: str):
    try:
        provider = embedding_provider()
        return provider.name, vectors(provider, [text_value])[0]
    except Exception:  # noqa: BLE001 - provider plugins must not leak transcripts or requests
        raise HTTPException(503, "embedding_unavailable") from None


@api.patch("/memories/{memory_id}")
def update_memory(memory_id: UUID, body: MemoryUpdate, user: Owner, session: DB) -> MemoryView:
    lock_user(session, user)
    if not can_process(session, user):
        raise HTTPException(403, "processing_consent_required")
    pair = session.execute(
        sourced(Memory, user).where(Memory.id == memory_id).with_for_update(of=Memory)
    ).one_or_none()
    if not pair:
        raise HTTPException(404, "not_found")
    row, segment = pair
    row.embedding_model, row.embedding = embedding_for(body.summary)
    row.summary, row.evidence = body.summary, "user_edited"
    result = memory_view(row, segment)
    session.commit()
    return result


@api.delete("/memories/{memory_id}", status_code=204)
def delete_memory(memory_id: UUID, user: Owner, session: DB):
    lock_user(session, user)
    memory = owned(session, Memory, user, memory_id)
    session.execute(delete(Insight).where(Insight.user_id == user, Insight.segment_id == memory.segment_id))
    session.execute(delete(Entity).where(Entity.user_id == user, Entity.segment_id == memory.segment_id))
    session.delete(memory)
    session.commit()
    return Response(status_code=204)


@api.get("/memories/{memory_id}/related")
def related_memories(memory_id: UUID, user: Owner, session: DB) -> list[MemoryView]:
    reference = owned(session, Memory, user, memory_id)
    if reference.embedding is None:
        return []
    distance = Memory.embedding.cosine_distance(reference.embedding)
    stmt = (
        sourced(Memory, user)
        .where(Memory.id != memory_id, Memory.embedding_model == reference.embedding_model, distance <= 0.7)
        .order_by(distance, Memory.id)
        .limit(5)
    )
    return [memory_view(*r) for r in session.execute(stmt)]


@api.get("/tasks")
def tasks(
    user: Owner, session: DB, limit: PageSize = 50, offset: Offset = 0, status: str | None = None
) -> list[TaskView]:
    query = tasks_sourced(user)
    if status:
        query = query.where(Task.status == status)
    return [
        task_view(*pair)
        for pair in session.execute(query.order_by(Task.id.desc()).offset(offset).limit(limit))
    ]


@api.post("/tasks", status_code=201)
def create_task(body: TaskCreate, user: Owner, session: DB) -> TaskView:
    lock_user(session, user)
    if not can_process(session, user):
        raise HTTPException(403, "processing_consent_required")
    row = Task(
        user_id=user,
        origin="manual",
        description=body.description,
        status="suggested",
        deadline=body.deadline,
        assignee=body.assignee,
        priority=body.priority,
    )
    session.add(row)
    session.commit()
    return task_view(row, None)


@activity_router.get("/{recording_id}/tasks")
def recording_tasks(recording_id: UUID, user: Owner, session: DB) -> list[TaskView]:
    owned(session, Recording, user, recording_id)
    query = sourced(Task, user).where(TranscriptSegment.recording_id == recording_id)
    return [task_view(*pair) for pair in session.execute(query.order_by(TranscriptSegment.position, Task.id))]


@api.patch("/tasks/{task_id}")
def update_task(task_id: UUID, body: TaskUpdate, user: Owner, session: DB) -> TaskView:
    lock_user(session, user)
    pair = session.execute(
        tasks_sourced(user).where(Task.id == task_id).with_for_update(of=Task)
    ).one_or_none()
    if not pair:
        raise HTTPException(404, "not_found")
    row, segment = pair
    if body.description is not None:
        row.description = body.description
    if body.status is not None:
        row.status = body.status
    if "deadline" in body.model_fields_set:
        row.deadline = body.deadline
    if "assignee" in body.model_fields_set:
        row.assignee = body.assignee
        row.meeting_assignee_id = None  # free-text override, not a speaker identity
    if body.priority is not None:
        row.priority = body.priority
    result = task_view(row, segment)
    session.commit()
    return result


def matches(body, user, session, *, original_only=False):
    stmt = time_filter(sourced(Memory, user), Memory.observed_at, body.since, body.until)
    if original_only:
        stmt = stmt.where(Memory.evidence == "asr_excerpt")
    if session.execute(stmt.with_only_columns(Memory.id).limit(1)).first() is None:
        return []
    lock_user(session, user)
    if not can_process(session, user):
        return []
    name, vector = embedding_for(body.query)
    distance = Memory.embedding.cosine_distance(vector)
    return session.execute(
        stmt.where(Memory.embedding_model == name, distance <= 0.70)
        .order_by(distance, Memory.id)
        .limit(body.limit)
    ).all()


@api.post("/search")
def search(body: SearchQuery, user: Owner, session: DB) -> list[MemoryView]:
    return [memory_view(*pair) for pair in matches(body, user, session)]


@api.post("/answers")
def answer(body: SearchQuery, user: Owner, session: DB) -> Answer:
    citations = [citation(segment) for _, segment in matches(body, user, session, original_only=True)]
    return Answer(kind="asr_excerpts" if citations else "no_matching_sources", citations=citations)


app.include_router(api)
app.include_router(account_router)
app.include_router(free_router)
app.include_router(v2)
app.include_router(product_router)
app.include_router(activity_router)
app.include_router(media_router)
app.include_router(mcp_router)
