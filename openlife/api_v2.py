import asyncio
from contextlib import suppress
from typing import Literal
from uuid import UUID, uuid4

import httpx
from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.responses import StreamingResponse
from pydantic import AwareDatetime, BaseModel, Field
from sqlalchemy import select

from .agenda import router as agenda_router
from .auth import DB, Owner
from .avatar import TRANSITIONS, AvatarEvent, State, transition
from .chat import ChatQuery, Result, allowed, auto_protocol_allowed, external_scope, run_chat, save_turn, sse
from .config import model_settings as settings
from .devices import router as devices_router
from .intelligence import fingerprint
from .life_timeline import router as timeline_router
from .meetings.api import router as meetings_router
from .memory_v2 import conversation, hybrid, insights
from .minutes import router as minutes_router
from .model_keys import ModelOwner
from .model_keys import router as keys_router
from .models import Bookmark, Recording, TranscriptSegment, now
from .models_v2 import ChatConsent, Insight, InsightRevision, RemoteASRConsent, Speaker
from .personal import router as personal_router
from .privacy import can_process, lock_user
from .realtime import router as realtime_router
from .remote_asr import LOCAL_MODELS, asr_model, asr_url, consent_scope
from .schemas import SearchQuery
from .voice import router as voice_router

router = APIRouter(prefix="/api/v2")
router.include_router(keys_router)
router.include_router(agenda_router)
router.include_router(personal_router)
router.include_router(voice_router)
router.include_router(meetings_router)
router.include_router(devices_router)
router.include_router(realtime_router)
router.include_router(timeline_router)
router.include_router(minutes_router)


class EditInsight(BaseModel):
    version: int = Field(ge=1)
    value: str = Field(min_length=1, max_length=1500, pattern=r"\S")


class RenameSpeaker(BaseModel):
    display_name: str | None = Field(default=None, min_length=1, max_length=80, pattern=r"\S")


class ConsentUpdate(BaseModel):
    accepted: bool
    scope: str = Field(min_length=64, max_length=64)
    auto_protocol: bool | None = None


@router.get("/asr/config")
def asr_config(user: ModelOwner, session: DB):
    url = settings().speech_source
    if not url:
        return {"available": False, "enabled": False, "scope": None, "host": None, "model": None}
    scope = consent_scope(url)
    grant = session.get(RemoteASRConsent, user)
    return {
        "available": True,
        "enabled": bool(can_process(session, user) and grant and grant.scope == scope),
        "scope": scope,
        "host": "этот компьютер" if url in LOCAL_MODELS else asr_url(url).host,
        "local": url in LOCAL_MODELS,
        "desktop": bool(settings().desktop_dir),
        "model": asr_model(url),
    }


@router.put("/asr/consent")
def remote_asr_consent(body: ConsentUpdate, user: ModelOwner, session: DB):
    url = settings().speech_source
    if not url or body.scope != consent_scope(url):
        raise HTTPException(409, "consent_version_mismatch")
    lock_user(session, user)
    if body.accepted:
        if not can_process(session, user):
            raise HTTPException(403, "processing_consent_required")
        session.merge(RemoteASRConsent(user_id=user, scope=body.scope))
    else:
        grant = session.get(RemoteASRConsent, user)
        if grant:
            session.delete(grant)
    session.commit()
    return asr_config(user, session)


@router.get("/conversations/{record_id}")
def get_conversation(record_id: UUID, user: Owner, session: DB):
    result = conversation(session, user, record_id)
    if result is None:
        raise HTTPException(404, "not_found")
    return {**result, "bookmarked": session.get(Bookmark, (user, record_id)) is not None}


@router.patch("/conversations/{record_id}/speakers/{label}")
def rename(record_id: UUID, label: str, body: RenameSpeaker, user: Owner, session: DB):
    person = session.get(Speaker, (record_id, user, label), with_for_update=True)
    if person is None:
        raise HTTPException(404, "not_found")
    person.display_name = body.display_name
    session.commit()
    return {"label": label, "display_name": body.display_name}


class ConfirmSource(BaseModel):
    segment_id: UUID
    quote: str = Field(min_length=1, max_length=10000)


@router.post("/conversations/{record_id}/memory")
def remember(record_id: UUID, body: ConfirmSource, user: Owner, session: DB):
    import httpx

    from .llm import ProviderError
    from .pipeline import remember_segment

    lock_user(session, user)
    if not can_process(session, user):
        raise HTTPException(403, "processing_consent_required")
    rec = session.scalar(
        select(Recording).where(
            Recording.id == record_id, Recording.user_id == user, Recording.status == "ready"
        )
    )
    seg = session.scalar(
        select(TranscriptSegment).where(
            TranscriptSegment.id == body.segment_id,
            TranscriptSegment.recording_id == record_id,
            TranscriptSegment.user_id == user,
        )
    )
    if not rec or not seg:
        raise HTTPException(404, "not_found")
    if body.quote != seg.text or not seg.text.strip() or seg.start < 0 or seg.end <= seg.start:
        raise HTTPException(409, "source_changed")
    try:
        ident = remember_segment(session, seg, rec)
    except (ValueError, RuntimeError, OSError, httpx.HTTPError, ProviderError):
        raise HTTPException(503, "memory_provider_unavailable") from None
    session.commit()
    return {"id": ident}


@router.get("/memory")
def list_insights(
    user: Owner,
    session: DB,
    family: Literal["episodic", "semantic", "entity", "task"] | None = None,
    since: AwareDatetime | None = None,
    until: AwareDatetime | None = None,
):
    if since and until and since >= until:
        raise HTTPException(422, "invalid_time_range")
    return insights(session, user, family=family, since=since, until=until)


def own_insight(session, user, insight_id, *, update=False):
    query = select(Insight).where(Insight.id == insight_id, Insight.user_id == user)
    row = session.scalar(query.with_for_update() if update else query)
    if not row:
        raise HTTPException(404, "not_found")
    return row


@router.get("/memory/{insight_id}/revisions")
def revisions(insight_id: UUID, user: Owner, session: DB):
    own_insight(session, user, insight_id)
    return [
        {"version": row.version, "value": row.value, "evidence": row.evidence, "replaced_at": row.replaced_at}
        for row in session.scalars(
            select(InsightRevision)
            .where(InsightRevision.insight_id == insight_id, InsightRevision.user_id == user)
            .order_by(InsightRevision.version.desc())
            .limit(100)
        )
    ]


@router.patch("/memory/{insight_id}")
def edit(insight_id: UUID, body: EditInsight, user: Owner, session: DB):
    row = own_insight(session, user, insight_id, update=True)
    if row.version != body.version:
        raise HTTPException(409, "stale_memory_version")
    stamp = fingerprint(body.value)
    duplicate = session.scalar(
        select(Insight.id).where(
            Insight.user_id == user,
            Insight.segment_id == row.segment_id,
            Insight.kind == row.kind,
            Insight.fingerprint == stamp,
            Insight.id != insight_id,
        )
    )
    if duplicate:
        raise HTTPException(409, "duplicate_observation")
    session.add(
        InsightRevision(
            insight_id=insight_id, user_id=user, version=row.version, value=row.value, evidence=row.evidence
        )
    )
    row.version += 1
    row.value, row.evidence, row.fingerprint, row.polarity = body.value, "user_edited", stamp, "unspecified"
    value = {"id": row.id, "version": row.version, "value": row.value, "evidence": row.evidence}
    session.commit()
    return value


@router.delete("/memory/{insight_id}", status_code=204)
def remove(insight_id: UUID, user: Owner, session: DB):
    session.delete(own_insight(session, user, insight_id, update=True))
    session.commit()
    return Response(status_code=204)


@router.post("/search")
def search(body: SearchQuery, user: Owner, session: DB):
    if body.since and body.until and body.since >= body.until:
        raise HTTPException(422, "invalid_time_range")
    lock_user(session, user)
    return hybrid(session, user, body.query, since=body.since, until=body.until, limit=body.limit)


@router.post("/chat/dictation")
async def dictate(request: Request, user: ModelOwner, session: DB):
    """Short, explicitly requested transcription. No recording or transcript is retained."""
    from pathlib import Path
    from tempfile import TemporaryDirectory

    from . import free
    from .audio import InvalidAudio, normalize
    from .remote_asr import speech_provider

    scope = request.headers.get("x-dictation-scope")
    initial = asr_config(user, session)
    if not initial["enabled"] or not scope or scope != initial["scope"]:
        raise HTTPException(403, "asr_consent_required")
    session.rollback()
    data = bytearray()
    async for chunk in request.stream():
        if len(data) + len(chunk) > 2_000_000:
            raise HTTPException(413, "dictation_too_large")
        data.extend(chunk)
    with TemporaryDirectory() as tmp:
        src = Path(tmp) / "source"
        wav = Path(tmp) / "voice.wav"
        src.write_bytes(data)
        try:
            await asyncio.to_thread(normalize, src, wav, 30)
        except InvalidAudio:
            raise HTTPException(422, "invalid_audio") from None
        lock_user(session, user)
        cfg = asr_config(user, session)
        if not cfg["enabled"] or scope != cfg["scope"]:
            raise HTTPException(403, "asr_consent_required")

        def transcribe():
            with free.ai_request(user):
                provider = speech_provider(settings().speech_source, read_timeout=30)
                _, parts = provider.transcribe(wav)
                return " ".join(p.text.strip() for p in parts).strip()

        try:
            result = await asyncio.to_thread(transcribe)
        except (ValueError, RuntimeError, OSError, httpx.HTTPError):
            raise HTTPException(503, "dictation_failed") from None
    return {"text": result[:500]}


@router.get("/chat/config")
def chat_config(user: ModelOwner, session: DB):
    cfg = settings()
    scope = external_scope() if cfg.llm_mode == "external" else None
    return {
        "provider": cfg.llm_mode,
        "local_ai": cfg.local_ai,
        "models": cfg.available_chat_models,
        "analysis_model": cfg.analysis_model or cfg.llm_model,
        "host": httpx.URL(cfg.llm_url or cfg.compatible_url).host if scope else None,
        "external_consent_scope": scope,
        "allowed": cfg.llm_mode != "off" and allowed(session, user),
        "auto_protocol": auto_protocol_allowed(session, user),
    }


@router.put("/chat/consent")
def consent(body: ConsentUpdate, user: ModelOwner, session: DB):
    if settings().llm_mode != "external" or body.scope != external_scope():
        raise HTTPException(409, "consent_version_mismatch")
    lock_user(session, user)
    row = session.get(ChatConsent, user)
    if body.accepted:
        if not can_process(session, user):
            raise HTTPException(403, "processing_consent_required")
        preserve = bool(row and row.scope == body.scope and row.auto_protocol)
        session.merge(
            ChatConsent(
                user_id=user,
                scope=body.scope,
                auto_protocol=preserve if body.auto_protocol is None else body.auto_protocol,
            )
        )
    elif row:
        session.delete(row)
    session.commit()
    return chat_config(user, session)


@router.post("/chat", response_model=Result)
async def chat(body: ChatQuery, user: ModelOwner, request: Request):
    if body.since and body.until and body.since >= body.until:
        raise HTTPException(422, "invalid_time_range")

    async def watch(task):
        while not task.done():
            if await request.is_disconnected():
                task.cancel()
                return False
            await asyncio.wait((task,), timeout=0.25)
        return True

    if "text/event-stream" not in request.headers.get("accept", ""):
        task = asyncio.create_task(run_chat(user, body))
        try:
            if not await watch(task):
                return Response(status_code=499)
            result = task.result()
            await asyncio.to_thread(save_turn, user, body, result)
            return result
        finally:
            if not task.done():
                task.cancel()
            with suppress(asyncio.CancelledError):
                await task

    async def stream():
        stages: asyncio.Queue[dict | None] = asyncio.Queue(maxsize=8)
        sequence = 0
        run_id = str(uuid4())

        def milestone(phase, sources_count):
            nonlocal sequence
            sequence += 1
            stages.put_nowait(
                {
                    "schema_version": 1,
                    "run_id": run_id,
                    "sequence": sequence,
                    "phase": phase,
                    "occurred_at": now().isoformat(),
                    "sources_count": sources_count,
                }
            )

        task = asyncio.create_task(run_chat(user, body, milestone))
        task.add_done_callback(lambda _: stages.put_nowait(None))
        try:
            yield sse("avatar", transition(State.IDLE, "request_started", 1))
            # Provider deltas are never sent to the client until the full JSON and citations are validated.
            while True:
                if await request.is_disconnected():
                    return
                try:
                    stage = await asyncio.wait_for(stages.get(), timeout=8)
                except TimeoutError:
                    yield ": connected\n\n"
                    continue
                if stage is None:
                    break
                yield sse("stage", stage)
            if isinstance(task.exception(), HTTPException):
                error = task.exception()
                yield sse("error", {"status": error.status_code, "detail": error.detail})
                return
            result = task.result()
            # Only stream citations after exact-text and ownership checks in run_chat.
            for claim in result.claims:
                yield sse("citation", claim)
            await asyncio.to_thread(save_turn, user, body, result)
            yield sse("answer", result)
            yield sse(
                "avatar",
                transition(State.THINKING, "failed" if result.kind == "unavailable" else "completed", 2),
            )
        finally:
            if not task.done():
                task.cancel()
            with suppress(asyncio.CancelledError, HTTPException):
                await task

    return StreamingResponse(stream(), media_type="text/event-stream", headers={"X-Accel-Buffering": "no"})


@router.get("/avatar/contract")
def avatar_contract():
    return {
        "version": "1.0",
        "states": list(State),
        "schema": AvatarEvent.model_json_schema(),
        "transitions": {
            name: {"from": sorted(states), "to": target} for name, (states, target) in TRANSITIONS.items()
        },
    }
