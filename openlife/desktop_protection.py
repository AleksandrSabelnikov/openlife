"""Enable Desktop audio encryption only after a verified portable backup."""

import base64
import os

from fastapi import APIRouter, HTTPException, Request
from sqlalchemy import select

from . import audio_vault as vault
from .auth import DB, LoginSession, Owner, require_unlocked
from .backup_archive import space
from .config import settings
from .desktop_backup import FINAL, Password, operation, save_backup
from .local_storage import LocalObjects
from .models import Recording
from .privacy import lock_user

router = APIRouter(prefix="/api/v2/desktop/protection")


def pending(directory, user):
    return vault.marker(directory, user).with_suffix(".pending")


def state(directory, user):
    try:
        key = vault.owner_key(directory, user)
    except vault.Unavailable:
        return "unavailable"
    if pending(directory, user).exists():
        return "pending"
    return "enabled" if key else "off"


@router.get("")
def protection(user: Owner):
    return {"state": state(settings().desktop_dir, user)}


@router.post("/draft")
def draft(user: Owner):
    directory = settings().desktop_dir
    try:
        key = vault.owner_key(directory, user)
    except vault.Unavailable:
        raise HTTPException(503, "audio_key_unavailable") from None
    if pending(directory, user).exists():
        raise HTTPException(409, "audio_migration_pending")
    if not key:
        return {"protected": False}
    # Domain-separated key for Web Crypto only; never expose the object key.
    secret = vault.derive(key, user.bytes, "openlife/drafts/v1")
    return {"protected": True, "key": base64.b64encode(secret).decode("ascii")}


def migrate(store, key, secret, expected=None):
    path = store.path(key)
    with path.open("rb") as src:
        if src.peek(len(vault.MAGIC)).startswith(vault.MAGIC):
            actual = vault.digest(vault.AudioReader(src, key, secret))
            if expected and actual != expected:
                raise OSError("audio_mismatch")
            return
        size = os.fstat(src.fileno()).st_size
        expected = expected or vault.digest(src)
    space(store.root, size + (size // vault.BLOCK + 2) * vault.TAG + vault.HEADER)

    def blocks():
        with path.open("rb") as src:
            while part := src.read(vault.BLOCK):
                yield part

    # Verify both the authenticated envelope and the original digest before replacing the old file.
    store.write(key, size, blocks(), secret, expected)


@router.post("")
def enable(request: Request, current: LoginSession, session: DB, body: Password | None = None):
    directory = settings().desktop_dir
    user = current.user_id
    with operation():
        lock_user(session, user)
        store = LocalObjects(directory)
        flag = pending(directory, user)
        records = session.scalars(select(Recording).where(Recording.user_id == user)).all()
        if any(r.status not in FINAL for r in records):
            raise HTTPException(409, "backup_wait")
        fresh = not flag.exists()
        if fresh:
            if vault.owner_key(directory, user):
                return {"state": "enabled"}
            if records and body is None:
                raise HTTPException(409, "backup_required")
            if records:
                backup = save_backup(request, current, body, protect=True)
                name = backup["filename"]
            else:
                name = ""
            flag.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            flag.write_text(name, encoding="ascii")
        name = flag.read_text(encoding="ascii")
        try:
            secret = vault.owner_key(directory, user, create=True)
        except vault.Unavailable:
            if fresh and not vault.marker(directory, user).exists():
                flag.unlink(missing_ok=True)
            raise HTTPException(503, "audio_key_unavailable") from None
        for record in records:
            require_unlocked(request, current)
            migrate(store, record.object_key, secret, record.sha256)
            peaks = record.object_key + "/peaks.json"
            if store.path(peaks).exists():
                migrate(store, peaks, secret)
        flag.unlink()
        return {"state": "enabled", "filename": name}
