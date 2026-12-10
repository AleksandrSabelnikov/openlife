"""Fixture for the disposable 0009 -> 0010 migration test; never uses deployment records."""

import os
import sys
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from openlife.db import engine
from openlife.models import Login, Memory, Recording, Task, Transcript, TranscriptSegment, User, now
from openlife.models_v2 import CaptureDevice

owner, record, segment = (UUID(int=i) for i in [901, 902, 903])
if os.getenv("OPENLIFE_INTEGRATION") != "1" or engine().url.host != "127.0.0.1" or engine().url.port != 56432:
    raise SystemExit("requires the disposable convergence database")
with Session(engine()) as db, db.begin():
    if sys.argv[1] == "seed":
        db.add(User(id=owner, email="migration-fixture@example.invalid", password_hash="not-a-login"))
        db.flush()
        db.add(
            Recording(
                id=record,
                user_id=owner,
                request_key="fixture",
                sha256="0" * 64,
                size_bytes=44,
                recorded_at=now(),
                status="ready",
            )
        )
        db.flush()
        db.add(Transcript(recording_id=record, user_id=owner, language="ru", provider="fixture"))
        db.flush()
        db.add(
            TranscriptSegment(
                id=segment, user_id=owner, recording_id=record, position=0, start=0, end=1, text="Проверка"
            )
        )
        db.flush()
        db.add(
            Memory(
                user_id=owner,
                segment_id=segment,
                observed_at=now(),
                summary="Наблюдение",
                embedding_model="fixture",
            )
        )
        db.add(Task(user_id=owner, segment_id=segment, description="Проверить", status="suggested"))
    elif sys.argv[1] == "register":
        from datetime import timedelta

        # A non-credential fixture; no plaintext bearer exists for this digest.
        db.add(Login(user_id=owner, token_hash="f" * 64, expires_at=now() + timedelta(days=1)))
        db.flush()
        db.add(
            CaptureDevice(user_id=owner, login_hash="f" * 64, label="migration fixture", platform="desktop")
        )
    elif sys.argv[1] == "revoke":
        login = db.get(Login, "f" * 64)
        assert login and login.user_id == owner
        db.delete(login)
    elif sys.argv[1] == "verify":
        assert db.get(Recording, record).status == "ready"
        assert db.get(TranscriptSegment, segment).text == "Проверка"
        assert (
            db.scalar(select(Memory.summary).where(Memory.user_id == owner, Memory.segment_id == segment))
            == "Наблюдение"
        )
        assert (
            db.scalar(select(Task.status).where(Task.user_id == owner, Task.segment_id == segment))
            == "suggested"
        )
        print("0009 fixture: existing conversation, source, memory and suggested task intact")
    else:
        raise ValueError("unknown fixture operation")
