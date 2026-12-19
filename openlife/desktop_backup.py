"""Local, single-account export and restore into a newly registered Desktop profile."""

import errno
import hashlib
import json
import os
import threading
from contextlib import closing, contextmanager
from datetime import date, datetime
from pathlib import Path
from tempfile import NamedTemporaryFile, TemporaryDirectory, TemporaryFile
from uuid import UUID, uuid4

from cryptography.exceptions import InvalidTag
from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field, SecretStr
from sqlalchemy import Date, DateTime, Uuid, func, select, text
from sqlalchemy.exc import DataError, IntegrityError
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from . import audio_vault
from .auth import DB, LoginSession, Owner, require_unlocked
from .backup_archive import BLOCK, MAX_FILE, Reader, encrypt, space, verify
from .config import settings
from .db import engine
from .local_storage import LocalObjects
from .models import Base, Recording, User, now
from .privacy import can_process, lock_user

router = APIRouter(prefix="/api/v2/desktop/backup")
busy = threading.Lock()
# Explicit v1 schema. User IDs are supplied by the destination session, never the file.
FIELDS = {
    "recordings": "id request_key sha256 size_bytes created_at recorded_at status attempts next_run_at error_code duration_seconds title media_format",
    "recording_activity": "recording_id run_id generation sequence attempt cancel_requested events started_at finished_at",
    "meeting_templates": "id spec",
    "meeting_workspaces": "recording_id info edits protocol version archived",
    "meeting_changes": "recording_id version operation changed_at delta",
    "conversation_marks": "id recording_id start end label created_at",
    "bookmarks": "recording_id created_at",
    "transcripts": "recording_id language provider",
    "speakers": "recording_id label display_name owner_hint",
    "speaker_turns": "id recording_id label start end",
    "transcript_segments": "id recording_id position start end text speaker",
    "entities": "id segment_id kind label",
    "events": "id segment_id occurred_at description evidence",
    "insights": "id segment_id observed_at kind family value version fingerprint polarity evidence",
    "insight_revisions": "insight_id version value evidence replaced_at",
    "memories": "id segment_id observed_at summary evidence embedding_model embedding",
    "memory_sources": "memory_id segment_id",
    "tasks": "id segment_id origin description status deadline assignee meeting_assignee_id priority",
    "personal_notes": "id kind text topic archived updated_at",
    "reminder_pauses": "kind source_id until",
    "chat_turns": "id question thread_id context kind mode claims usage created_at",
}
FINAL = ("ready", "failed", "cancelled")


class Password(BaseModel):
    password: SecretStr = Field(min_length=12, max_length=256)


@contextmanager
def operation():
    if not busy.acquire(blocking=False):
        raise HTTPException(409, "backup_busy")
    try:
        yield
    except audio_vault.Unavailable:
        raise HTTPException(503, "audio_key_unavailable") from None
    except OSError as exc:
        if exc.errno in (errno.ENOSPC, getattr(errno, "EDQUOT", -1)):
            raise HTTPException(507, "backup_space") from None
        raise HTTPException(409, "backup_storage") from None
    except (ValueError, TypeError, KeyError, OverflowError, InvalidTag, DataError, IntegrityError):
        raise HTTPException(422, "backup_invalid") from None
    finally:
        busy.release()


def owned(table, user):
    if table.name in ("meeting_changes", "recording_activity"):
        return table.c.recording_id.in_(select(Recording.id).where(Recording.user_id == user))
    return table.c.user_id == user


def summary(session, user):
    counts = {}
    total = 0
    for name in FIELDS:
        table = Base.metadata.tables[name]
        count, size = session.execute(
            select(func.count(), func.sum(func.pg_column_size(table.table_valued()))).where(
                owned(table, user)
            )
        ).one()
        counts[name] = count
        total += size or 0
    audio = session.scalar(select(func.sum(Recording.size_bytes)).where(Recording.user_id == user))
    waiting = session.scalar(
        select(func.count()).where(Recording.user_id == user, Recording.status.not_in(FINAL))
    )
    return {"counts": counts, "bytes": int(total + (audio or 0)), "waiting": waiting}


def encode(value):
    data = json.dumps(value, ensure_ascii=False, default=str, allow_nan=False).encode()
    if len(data) > 64 * BLOCK:
        raise HTTPException(413, "backup_large")
    return len(data).to_bytes(4, "big") + data


def snapshot(session, user, info, protect=False):
    root = LocalObjects(settings().desktop_dir)
    protect = protect or audio_vault.owner_key(root.directory, user) is not None
    yield encode({"counts": info["counts"], "name": session.get(User, user).name, "protected": protect})
    for name, fields in FIELDS.items():
        table = Base.metadata.tables[name]
        query = select(*(table.c[k] for k in fields.split())).where(owned(table, user))
        for result in session.execute(query.execution_options(yield_per=256)).mappings():
            row = dict(result)
            if row.get("embedding") is not None:
                row["embedding"] = list(map(float, row["embedding"]))
            yield encode(row)
            if name != "recordings":
                continue
            key = f"recordings/{user}/{row['id']}"
            peaks = key + "/peaks.json"
            digest = hashlib.sha256()
            reader, size = root.reader(key)
            with closing(reader) as src:
                if size != row["size_bytes"]:
                    raise ValueError
                while chunk := src.read(BLOCK):
                    digest.update(chunk)
                    yield chunk
            if digest.hexdigest() != row["sha256"]:
                raise ValueError
            if root.path(peaks).exists():
                with closing(root.reader(peaks)[0]) as src:
                    yield encode(json.loads(src.read()))
            else:
                yield encode(None)


@router.get("")
def preview(user: Owner, session: DB):
    return summary(session, user)


@router.post("")
def create(request: Request, current: LoginSession, body: Password):
    with operation():
        return save_backup(request, current, body)


def save_backup(request, current, body, protect=False):
    directory = request.app.state.backups
    with Session(engine()) as session:
        session.execute(text("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY"))
        user = current.user_id
        info = summary(session, user)
        if info["waiting"]:
            raise HTTPException(409, "backup_wait")
        if info["bytes"] > MAX_FILE:
            raise HTTPException(413, "backup_large")
        directory.mkdir(mode=0o700, parents=True, exist_ok=True)
        space(directory, info["bytes"])
        target = directory / f"OpenLife-{now():%Y%m%d-%H%M%S}-{uuid4().hex[:8]}.openlife"
        with NamedTemporaryFile(dir=directory, suffix=".part", delete=False) as file:
            try:
                encrypt(file, body.password.get_secret_value(), snapshot(session, user, info, protect))
                size = os.fstat(file.fileno()).st_size
                file.close()
                require_unlocked(request, current)
                os.replace(file.name, target)
            finally:
                file.close()
                Path(file.name).unlink(missing_ok=True)
        return {"filename": target.name, "bytes": size}


def convert(table, row, user):
    if not isinstance(row, dict) or set(row) != set(FIELDS[table.name].split()):
        raise ValueError
    for key, value in row.items():
        if value is None:
            continue
        kind = table.c[key].type
        if isinstance(kind, Uuid):
            row[key] = UUID(str(value))
        elif isinstance(kind, DateTime):
            row[key] = datetime.fromisoformat(value)
        elif isinstance(kind, Date):
            row[key] = date.fromisoformat(value)
    if "user_id" in table.c:
        row["user_id"] = user
    return row


def unpack(reader, session, user, staging):
    info = reader.row()
    counts = info["counts"]
    if set(counts) != set(FIELDS) or any(type(n) is not int or n < 0 for n in counts.values()):
        raise ValueError
    secret = audio_vault.owner_key(settings().desktop_dir, user, create=info.get("protected") is True)
    if info["name"] and not session.get(User, user).name:
        session.get(User, user).name = info["name"]
    recordings = set()
    for name in FIELDS:
        table = Base.metadata.tables[name]
        batch = []
        for _ in range(counts[name]):
            row = convert(table, reader.row(), user)
            if "recording_id" in row and row["recording_id"] not in recordings:
                raise ValueError
            if name == "recordings":
                if row["status"] not in FINAL or not 0 < row["size_bytes"] <= MAX_FILE:
                    raise ValueError
                recordings.add(row["id"])
                # Retention starts on this computer; keep the original meeting time.
                row["created_at"] = now()
                key = f"recordings/{user}/{row['id']}"
                digest = hashlib.sha256()

                def chunks():
                    for part in reader.take(row["size_bytes"]):
                        digest.update(part)
                        yield part

                staging.write(key, row["size_bytes"], chunks(), secret, row["sha256"] if secret else None)
                if digest.hexdigest() != row["sha256"]:
                    raise ValueError
                wave = reader.row()
                if wave is not None:
                    data = json.dumps(wave).encode()
                    staging.write(key + "/peaks.json", len(data), [data], secret)
            batch.append(row)
            if len(batch) == 128:
                session.execute(table.insert(), batch)
                batch.clear()
        if batch:
            session.execute(table.insert(), batch)
    reader.finish()
    return counts


def install(request, current, archive, secret, size):
    directory = settings().desktop_dir
    blocks = verify(archive, secret.password.get_secret_value())
    space(directory, size)
    with Session(engine()) as session, TemporaryDirectory(dir=directory) as temp:
        user = current.user_id
        lock_user(session, user)
        if not can_process(session, user):
            raise HTTPException(409, "backup_consent")
        configured = ("model_keys", "chat_consents", "remote_asr_consents", "webhooks", "voice_profiles")
        if (
            session.scalar(select(func.count(User.id))) != 1
            or any(summary(session, user)["counts"].values())
            or any(
                session.scalar(select(func.count()).select_from(Base.metadata.tables[t])) for t in configured
            )
        ):
            raise HTTPException(409, "backup_not_empty")
        staging = LocalObjects(Path(temp))
        counts = unpack(Reader(blocks), session, user, staging)
        root = LocalObjects(directory)
        installed = []
        try:
            for src in staging.root.iterdir():
                dest = root.root / src.name
                os.link(src, dest)
                installed.append(dest)
            require_unlocked(request, current)
            session.commit()
        except BaseException:
            for dest in installed:
                dest.unlink(missing_ok=True)
            raise
        return {"counts": counts}


@router.post("/restore")
async def restore(request: Request, current: LoginSession):
    size = int(request.headers.get("content-length", "0"))
    if not 0 < size <= MAX_FILE + 4097:
        raise HTTPException(413, "backup_large")
    directory = settings().desktop_dir
    with operation(), TemporaryFile(dir=directory) as file:
        space(directory, size * 2)
        prefix = bytearray()
        secret = None
        async for chunk in request.stream():
            if secret is None:
                line, sep, chunk = chunk.partition(b"\n")
                if len(prefix) + len(line) > 4096:
                    raise ValueError
                prefix.extend(line)
                if not sep:
                    continue
                secret = Password.model_validate_json(prefix)
            if chunk:
                await run_in_threadpool(file.write, chunk)
        if secret is None or file.tell() + len(prefix) + 1 != size:
            raise ValueError
        return await run_in_threadpool(install, request, current, file, secret, size)
