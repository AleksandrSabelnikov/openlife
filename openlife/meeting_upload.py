"""Length-framed batch upload: bounded RAM, no client paths or remote URLs."""

import asyncio
import hashlib
import json
import shutil
import wave
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import UUID

from fastapi import HTTPException, Request
from pydantic import ValidationError
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from . import storage
from .audio import AudioTooLong, InvalidAudio, normalize
from .config import settings
from .db import engine
from .ingestion import ingest
from .meeting_domain import BUILTINS, Info
from .meeting_models import MeetingTemplate
from .models import Recording
from .privacy import can_process

MAX_MANIFEST = 65536
EXT = {".wav", ".mp3", ".flac", ".ogg", ".m4a", ".mp4", ".webm", ".mov", ".aac", ".mkv", ".3gp"}
_slots = asyncio.Semaphore(2)
TYPES = {
    "wav": {"audio/wav", "audio/x-wav", "audio/wave", "audio/vnd.wave"},
    "mp3": {"audio/mpeg", "audio/mp3"},
    "flac": {"audio/flac", "audio/x-flac"},
    "ogg": {"audio/ogg", "video/ogg", "application/ogg"},
    "mov": {
        "audio/mp4",
        "video/mp4",
        "audio/x-m4a",
        "audio/m4a",
        "video/quicktime",
        "video/3gpp",
        "audio/3gpp",
    },
    "matroska": {"audio/webm", "video/webm", "video/x-matroska", "audio/x-matroska"},
    "aac": {"audio/aac", "audio/x-aac"},
}


def prepare(owner, key, path, limit, digest, *, reuse=True):
    folder = path.parent
    try:
        with path.open("rb") as src:
            length = int.from_bytes(src.read(4), "big")
            if not 0 < length <= MAX_MANIFEST:
                raise ValueError
            manifest = json.loads(src.read(length))
            info = Info.model_validate(manifest["info"])
            spec = BUILTINS.get(info.template)
            if not spec:
                with Session(engine()) as db:
                    custom = db.get(MeetingTemplate, UUID(info.template))
                    if not custom or custom.user_id != owner:
                        raise ValueError
                    spec = custom.spec
            files = manifest["files"]
            if (
                not isinstance(files, list)
                or not 1 <= len(files) <= 12
                or len({p.id for p in info.participants}) != len(info.participants)
            ):
                raise ValueError
            result = folder / "meeting.wav"
            tracks = []
            frames = 0
            with wave.open(str(result), "wb") as out:
                out.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
                for item in files:
                    name, size, mime = item["name"], item["size"], item["type"]
                    if (
                        not isinstance(name, str)
                        or len(name) > 240
                        or Path(name).suffix.lower() not in EXT
                        or not isinstance(mime, str)
                        or not (
                            mime in ("", "application/octet-stream", "application/ogg")
                            or mime.startswith(("audio/", "video/"))
                        )
                    ):
                        raise HTTPException(415, "unsupported_media_type")
                    if type(size) is not int or not 0 < size <= limit:
                        raise ValueError
                    raw = folder / "part"
                    wav = folder / "converted.wav"
                    with raw.open("wb") as target:
                        left = size
                        while left:
                            b = src.read(min(left, 65536))
                            if not b:
                                raise ValueError
                            target.write(b)
                            left -= len(b)
                    _, detected = normalize(raw, wav, settings().max_audio_seconds - frames // 16000)
                    ext = Path(name).suffix.lower()[1:]
                    expected = {
                        "mp4": "mov",
                        "m4a": "mov",
                        "3gp": "mov",
                        "webm": "matroska",
                        "mkv": "matroska",
                    }.get(ext, ext)
                    declared = mime.partition(";")[0].strip().lower()
                    if detected != expected or declared not in TYPES.get(detected, set()) | {
                        "",
                        "application/octet-stream",
                    }:
                        raise HTTPException(415, "unsupported_media_type")
                    with wave.open(str(wav), "rb") as clip:
                        n = clip.getnframes()
                        if (n + frames) * 2 + 44 > limit or (
                            n + frames
                        ) > settings().max_audio_seconds * 16000:
                            raise HTTPException(413, "prepared_audio_too_large")
                        start = frames / 16000
                        while b := clip.readframes(32768):
                            out.writeframesraw(b)
                        frames += n
                        tracks.append({"name": Path(name).name, "start": start, "end": frames / 16000})
                    raw.unlink()
                    wav.unlink()
                if src.read(1):
                    raise ValueError
        meta = {
            **info.model_dump(mode="json"),
            "tracks": tracks,
            "template_spec": spec,
            "upload_digest": digest,
        }
        with result.open("rb") as f:
            sha = hashlib.file_digest(f, "sha256").hexdigest()
        record, reused = ingest(
            owner,
            "meet:" + str(key),
            result,
            result.stat().st_size,
            sha,
            info.date,
            prefer_existing=reuse,
            meeting=meta,
        )
        return {"id": record.id, "status": record.status, "reused": reused}
    except AudioTooLong:
        raise HTTPException(413, "audio_too_long") from None
    except InvalidAudio:
        raise HTTPException(415, "no_decodable_audio") from None
    except (ValueError, TypeError, KeyError, ValidationError):
        raise HTTPException(422, "invalid_meeting_upload") from None


async def upload(request: Request, owner, key):
    if _slots.locked():
        raise HTTPException(429, "media_preparation_busy")
    async with _slots:
        return await receive_upload(request, owner, key)


def prepare_import(owner, key, source_id, info):
    with TemporaryDirectory(prefix="meetings-import-") as tmp:
        folder = Path(tmp)
        with Session(engine()) as db:
            row = db.get(Recording, source_id)
            if not row or row.user_id != owner:
                raise HTTPException(404, "not_found")
            if not can_process(db, owner):
                raise HTTPException(403, "processing_consent_required")
            if row.status != "ready":
                raise HTTPException(409, "recording_not_ready")
            size, obj, fmt = row.size_bytes, row.object_key, row.media_format
        limit = settings().max_upload_bytes
        if size > limit:
            raise HTTPException(413, "audio_too_large")
        ext = {"matroska": "mkv", "mov": "mp4"}.get(fmt, fmt)
        if "." + str(ext) not in EXT:
            raise HTTPException(415, "unsupported_media_type")
        manifest = json.dumps(
            {
                "files": [{"name": f"{source_id}.{ext}", "size": size, "type": "application/octet-stream"}],
                "info": info.model_dump(mode="json"),
            },
            sort_keys=True,
        ).encode()
        source = folder / "source"
        batch = folder / "batch"
        storage.download(obj, source)
        with batch.open("wb") as out, source.open("rb") as src:
            out.write(len(manifest).to_bytes(4, "big"))
            out.write(manifest)
            shutil.copyfileobj(src, out, 65536)
        source.unlink()
        with batch.open("rb") as src:
            digest = hashlib.file_digest(src, "sha256").hexdigest()
        return prepare(owner, key, batch, limit, digest, reuse=False)


async def import_recording(owner, key, source_id, info):
    if _slots.locked():
        raise HTTPException(429, "media_preparation_busy")
    async with _slots:
        return await run_in_threadpool(prepare_import, owner, key, source_id, info)


async def receive_upload(request: Request, owner, key):
    if request.headers.get("content-type") != "application/vnd.openlife.meeting":
        raise HTTPException(415, "expected_meeting_upload")
    limit = settings().max_upload_bytes

    def consent():
        with Session(engine()) as db:
            return can_process(db, owner)

    if not await run_in_threadpool(consent):
        raise HTTPException(403, "processing_consent_required")
    with TemporaryDirectory(prefix="meetings-") as tmp:
        file = Path(tmp) / "batch"
        n = 0
        h = hashlib.sha256()
        with file.open("wb") as out:
            async for chunk in request.stream():
                n += len(chunk)
                if n > limit + MAX_MANIFEST + 4:
                    raise HTTPException(413, "audio_too_large")
                h.update(chunk)
                await run_in_threadpool(out.write, chunk)
        return await run_in_threadpool(prepare, owner, key, file, limit, h.hexdigest())
