"""Bounded capture transport. Only the ordinary ingestion pipeline commits audio."""

import asyncio
import hashlib
import json
import os
import wave
from datetime import datetime
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Literal
from urllib.parse import urlsplit
from uuid import UUID

import httpx
from fastapi import APIRouter, Header, HTTPException, Request, WebSocket, WebSocketDisconnect
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, SecretStr, ValidationError
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from . import live_speakers
from .auth import DB, Owner, digest
from .chat import allowed
from .config import model_context
from .config import model_settings as settings
from .db import engine
from .extract import promise_text
from .ingestion import ingest
from .intelligence import analyze
from .live_priority import PriorityWindow, prioritize
from .live_review import LiveReview
from .llm import ProviderError
from .local_speech import LocalWhisper
from .model_keys import ModelOwner, personal_settings
from .models import Login, now
from .models_v2 import RemoteASRConsent
from .pcm_windows import WindowClock
from .privacy import can_process
from .remote_asr import LOCAL_MODELS, TailnetWhisper, consent_scope

router = APIRouter()
RATE = 16000
MAX_AUDIO = RATE * 2 * 240


class Start(BaseModel):
    model_config = ConfigDict(extra="forbid")
    v: Literal[1]
    token: SecretStr = Field(min_length=43, max_length=43)
    session_id: UUID
    recorded_at: AwareDatetime
    sample_rate: Literal[16000]
    channels: Literal[1]


class Capture:
    def __init__(self):
        self.audio = bytearray()
        self.frames: list[tuple[int, int]] = []

    def append(self, raw: bytes) -> str:
        if not 6 <= len(raw) <= 32004 or len(raw) % 2:
            raise ValueError("invalid_frame")
        seq = int.from_bytes(raw[:4], "big")
        data = memoryview(raw)[4:]
        if seq > len(self.frames):
            return "resend"
        if seq < len(self.frames):
            a, b = self.frames[seq]
            if memoryview(self.audio)[a:b] != data:
                raise ValueError("conflicting_replay")
        else:
            size = len(self.audio)
            if size + len(data) > MAX_AUDIO or seq >= 12000:
                raise ValueError("capture_limit")
            self.audio.extend(data)
            self.frames.append((size, len(self.audio)))
        return "ack"


def authorize(token_hash):
    with Session(engine()) as db:
        login = db.get(Login, token_hash)
        if not login or login.expires_at <= now() or not can_process(db, login.user_id):
            raise PermissionError
        url = settings().speech_source
        grant = db.get(RemoteASRConsent, login.user_id) if url else None
        return login.user_id, url if grant and grant.scope == consent_scope(url) else None


def wav(path, pcm):
    with wave.open(str(path), "wb") as file:
        file.setparams((1, 2, RATE, 0, "NONE", "not compressed"))
        file.writeframes(pcm)


def model_allowed(owner):
    with Session(engine()) as db:
        return settings().llm_mode != "off" and allowed(db, owner)


def transcribe(url, pcm, offset):
    if not any(pcm):  # Exact digital silence; do not threshold away quiet speakers.
        return []
    with TemporaryDirectory() as d:
        clip = Path(d) / "window.wav"
        wav(clip, pcm)
        provider = LocalWhisper() if url in LOCAL_MODELS else TailnetWhisper(url, read_timeout=8)
        _, segments = provider.transcribe(clip)
    base = offset / (RATE * 2)
    return [{"start": base + max(0, s.start), "end": base + s.end, "text": s.text} for s in segments]


def finalize(owner: UUID, ident: UUID, stamp: datetime, pcm: bytearray):
    with TemporaryDirectory() as d:
        path = Path(d) / "take.wav"
        wav(path, pcm)
        with path.open("rb") as file:
            checksum = hashlib.file_digest(file, "sha256").hexdigest()
        record, _ = ingest(owner, str(ident), path, path.stat().st_size, checksum, stamp)
    return record.id


_active: dict[UUID, dict] = {}
_slots = asyncio.Semaphore(8)
_asr_slots = asyncio.Semaphore(2)
_model_slot = asyncio.Semaphore(1)


def preview_speakers(pcm, segments):
    with TemporaryDirectory() as d:
        clip = Path(d) / "preview.wav"
        wav(clip, pcm)
        return live_speakers.describe(clip, segments)


@router.delete("/realtime/preview", status_code=204)
async def clear_preview(user: Owner, x_caption_session: UUID = Header()):
    live_speakers.forget((user, x_caption_session))


@router.post("/realtime/preview")
async def preview(
    request: Request, user: ModelOwner, session: DB, x_caption_session: UUID | None = Header(None)
):
    """Transcribe a short PCM16 mono window without creating a recording or a job."""
    url = settings().speech_source
    grant = session.get(RemoteASRConsent, user)
    if (
        settings().deployment_mode != "community"
        or not url
        or not can_process(session, user)
        or not grant
        or grant.scope != consent_scope(url)
    ):
        raise HTTPException(403, "preview_unavailable")
    session.rollback()
    if request.headers.get("content-type") != "application/octet-stream":
        raise HTTPException(415, "expected_pcm")
    if _asr_slots.locked():
        raise HTTPException(429, "preview_busy")
    async with _asr_slots:
        pcm = bytearray()
        async for part in request.stream():
            if len(pcm) + len(part) > RATE * 2 * 6:
                raise HTTPException(413, "preview_too_long")
            pcm.extend(part)
        if not pcm or len(pcm) % 2:
            raise HTTPException(422, "invalid_pcm")
        try:
            segments = await run_in_threadpool(transcribe, url, pcm, 0)
        except (OSError, ValueError, RuntimeError, httpx.HTTPError):
            raise HTTPException(503, "preview_unavailable") from None
        key = (user, x_caption_session)
        cfg = settings()
        if segments and x_caption_session and cfg.diarization_segmentation and cfg.diarization_embedding:
            try:
                labels, vectors = await run_in_threadpool(preview_speakers, pcm, segments)
                live_speakers.annotate(key, segments, labels, vectors)
            except Exception:  # noqa: BLE001 - optional local detection must not drop recognized text
                pass
        grant = session.get(RemoteASRConsent, user)
        if not can_process(session, user) or not grant or grant.scope != consent_scope(url):
            live_speakers.forget(key)
            raise HTTPException(403, "preview_unavailable")
        for segment in segments:
            segment["tags"] = live_tags(segment["text"])
        return {"text": " ".join(s["text"].strip() for s in segments).strip(), "segments": segments}


def live_tags(text):
    tags = set()
    for item in analyze(text):
        if item.kind == "open_question":
            tags.add("question")
        elif item.polarity == "stated" and "?" not in item.value:
            if item.kind in ("agreement", "decision"):
                tags.add("decision")
            elif item.kind in ("task", "deadline", "commitment"):
                tags.add(item.kind)
    if promise_text(text):
        tags.add("commitment")
    return sorted(tags)


@router.get("/realtime/active")
def active_capture(user: ModelOwner, session: DB):
    if not can_process(session, user):
        raise HTTPException(403, "processing_consent_required")
    current = _active.get(user)
    if not current:
        return {"scope": "this_worker", "session": None}
    login = session.get(Login, current["login"])
    if login is None or login.user_id != user or login.expires_at <= now():
        return {"scope": "this_worker", "session": None}
    public = {key: current[key] for key in ("id", "at", "samples")}
    url = settings().speech_source
    grant = session.get(RemoteASRConsent, user) if url else None
    public["segments"] = current["segments"] if grant and grant.scope == consent_scope(url) else []
    return {"scope": "this_worker", "session": public}


@router.websocket("/realtime")
async def realtime(ws: WebSocket):
    if os.getenv("OPENLIFE_REALTIME_ENABLED") != "1":
        return await ws.close(code=1008)
    cfg = settings()
    if cfg.deployment_mode == "cloud":
        return await ws.close(code=1008)
    origin = ws.headers.get("origin")
    public = urlsplit(cfg.public_url)
    if origin and origin != f"{public.scheme}://{public.netloc}":
        return await ws.close(code=1008)
    if ws.url.scheme != "wss" and (not ws.client or ws.client.host not in ("127.0.0.1", "::1")):
        return await ws.close(code=1008)
    if _slots.locked():
        return await ws.close(code=1013)
    async with _slots:
        await ws.accept()
        claimed = None
        context_token = None
        try:
            first = await asyncio.wait_for(ws.receive(), 5)
            if first["type"] == "websocket.disconnect":
                return
            start = first.get("text") or ""
            if not start or len(start) > 1024:
                raise ValueError
            hello = Start.model_validate_json(start)
            hashed = digest(hello.token.get_secret_value())
            ident, stamp = hello.session_id, hello.recorded_at
            del hello, start, first
            owner, url = await run_in_threadpool(authorize, hashed)

            def load_config():
                with Session(engine()) as db:
                    return personal_settings(db, owner)

            context_token = model_context.set(await run_in_threadpool(load_config))
            owner, url = await run_in_threadpool(authorize, hashed)
            session_asr = url
            if owner in _active:
                return await ws.close(code=1013)
            current = {"login": hashed, "id": ident, "at": stamp, "samples": 0, "segments": []}
            _active[owner] = current
            claimed = owner
            take, clock, review = Capture(), WindowClock(), LiveReview(ident)
            ranking = PriorityWindow()
            deadline = asyncio.get_running_loop().time() + 600
            await ws.send_json({"type": "ready", "next_seq": 0, "credit": 1, "asr": bool(url)})
            for _ in range(16000):
                if asyncio.get_running_loop().time() >= deadline:
                    raise TimeoutError
                event = await asyncio.wait_for(ws.receive(), 30)
                if event["type"] == "websocket.disconnect":
                    break
                owner, url = await run_in_threadpool(authorize, hashed)
                # Grant at handshake is an upper bound. Never send earlier PCM to
                # a newly enabled endpoint; reconnect to opt into that scope.
                if session_asr and url != session_asr:
                    session_asr = None
                    current["segments"] = []
                    review = LiveReview(ident)
                    ranking = PriorityWindow()
                url = session_asr
                raw = event.get("bytes")
                if raw is not None:
                    response = take.append(raw)
                    current["samples"] = len(take.audio) // 2
                    window = clock.pop(take.audio) if url else None
                    if window is not None:
                        offset, end = window
                        if url and not _asr_slots.locked():
                            async with _asr_slots:
                                try:
                                    segments = await run_in_threadpool(
                                        transcribe, url, take.audio[offset:end], offset
                                    )
                                except (OSError, ValueError, RuntimeError, httpx.HTTPError):
                                    await ws.send_json({"type": "interim_unavailable"})
                                else:
                                    _, current_url = await run_in_threadpool(authorize, hashed)
                                    if current_url != url:
                                        raise PermissionError
                                    current["segments"] = review.offer(offset, segments)
                                    await ws.send_json(
                                        {
                                            "type": "interim",
                                            "segments": current["segments"],
                                            "offset_bytes": offset,
                                        }
                                    )
                        elif url:
                            await ws.send_json({"type": "interim_unavailable"})
                    await ws.send_json({"type": response, "next_seq": len(take.frames), "credit": 1})
                    continue
                text = event.get("text") or ""
                if len(text) > 3072:
                    raise ValueError
                command = json.loads(text)
                if isinstance(command, dict) and command.get("type") == "confirm_segments":
                    ids = command.get("ids")
                    if not isinstance(ids, list):
                        raise ValueError
                    try:
                        items = review.confirm(ids)
                    except ValueError:
                        await ws.send_json({"type": "review_expired"})
                    else:
                        await ws.send_json({"type": "proposals", "items": items})
                        ranking.update(items)
                        if not _model_slot.locked() and await run_in_threadpool(model_allowed, owner):
                            batch = ranking.batch()
                            if batch:
                                async with _model_slot:
                                    try:
                                        selected = await asyncio.wait_for(prioritize(batch), 8)
                                    except (ProviderError, TimeoutError, httpx.HTTPError):
                                        await ws.send_json({"type": "priority_unavailable"})
                                    else:
                                        await run_in_threadpool(authorize, hashed)
                                        if await run_in_threadpool(model_allowed, owner):
                                            await ws.send_json({"type": "priority", "ids": selected})
                    continue
                if not take.frames or command != {"type": "finish", "chunks": len(take.frames)}:
                    raise ValueError
                result = await run_in_threadpool(finalize, owner, ident, stamp, take.audio)
                await ws.send_json({"type": "receipt", "recording_id": str(result)})
                return await ws.close()
            else:
                await ws.close(code=1008)
        except WebSocketDisconnect:
            pass
        except (ValueError, ValidationError, PermissionError, TimeoutError, HTTPException):
            await ws.close(code=1008)
        finally:
            if context_token is not None:
                model_context.reset(context_token)
            if claimed is not None:
                _active.pop(claimed, None)
