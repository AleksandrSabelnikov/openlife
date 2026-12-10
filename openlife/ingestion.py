import math
import wave
from pathlib import Path
from tempfile import TemporaryDirectory

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from . import free, storage
from .activity import new_activity, observe, revision
from .audio import AudioTooLong, InvalidAudio, normalize
from .config import settings
from .db import engine
from .meetings.models import Meeting
from .models import Recording, RecordingActivity, RecordingReuse, now
from .privacy import can_process, lock_user
from .schemas import RecordingView


def ingest(
    user_id, key, file: Path, size: int, sha256: str, recorded_at, prefer_existing=False, *, meeting=None
):
    duration = None
    if free.cloud():
        try:
            with TemporaryDirectory() as tmp:
                prepared = file
                if meeting is None:
                    prepared = Path(tmp) / "measured.wav"
                    normalize(file, prepared, settings().max_audio_seconds)
                with wave.open(str(prepared)) as wav:
                    duration = math.ceil(wav.getnframes() / wav.getframerate())
        except AudioTooLong:
            raise HTTPException(413, "audio_too_long") from None
        except (InvalidAudio, wave.Error, EOFError):
            raise HTTPException(415, "invalid_audio") from None
    # Reserve the object key durably before contacting S3 so every attempted upload can be purged.
    with Session(engine()) as session, session.begin():
        lock_user(session, user_id)
        if not can_process(session, user_id):
            raise HTTPException(403, "processing_consent_required")
        # Every binding (original reservation or alias) is made under the same owner lock.
        receipt = session.execute(
            select(Recording, RecordingReuse.meeting_digest)
            .join(RecordingReuse)
            .where(RecordingReuse.user_id == user_id, RecordingReuse.request_key == key)
        ).one_or_none()
        if receipt:
            alias, digest = receipt
            if digest is not None and meeting is not None and digest == meeting["upload_digest"]:
                return RecordingView.model_validate(alias), True
            if meeting is not None or session.get(Meeting, alias.id) is not None:
                raise HTTPException(409, "idempotency_key_conflict")
            if alias.sha256 != sha256 or alias.size_bytes != size or recorded_at is not None:
                raise HTTPException(409, "idempotency_key_conflict")
            return RecordingView.model_validate(alias), True
        row = session.scalar(
            select(Recording).where(Recording.user_id == user_id, Recording.request_key == key)
        )
        if row:
            existing = session.get(Meeting, row.id)
            if (existing is None) != (meeting is None):
                raise HTTPException(409, "idempotency_key_conflict")
            if meeting is not None:
                if not existing or existing.info.get("upload_digest") != meeting["upload_digest"]:
                    raise HTTPException(409, "idempotency_key_conflict")
            if row.sha256 != sha256 or (recorded_at is not None and row.recorded_at != recorded_at):
                raise HTTPException(409, "idempotency_key_conflict")
            if row.status not in ("uploading", "upload_failed"):
                return RecordingView.model_validate(row), False
        else:
            if meeting is not None and prefer_existing:
                # The same audio can intentionally be processed using a different protocol format.
                # The owner lock also serializes simultaneous uploads of identical audio.
                existing = session.scalar(
                    select(Recording)
                    .join(Meeting, Meeting.recording_id == Recording.id)
                    .where(
                        Recording.user_id == user_id,
                        Recording.sha256 == sha256,
                        Recording.size_bytes == size,
                        Meeting.info["template"].astext == meeting["template"],
                        Recording.status.in_(("ready", "queued", "uploading")),
                        Meeting.info["transcript_deleted"].astext.is_distinct_from("true"),
                        Meeting.protocol["status"].astext.is_distinct_from("deleted"),
                    )
                    .order_by((Recording.status == "ready").desc(), Recording.created_at.desc(), Recording.id)
                    .limit(1)
                )
                if existing:
                    session.add(
                        RecordingReuse(
                            user_id=user_id,
                            request_key=key,
                            recording_id=existing.id,
                            meeting_digest=meeting["upload_digest"],
                        )
                    )
                    return RecordingView.model_validate(existing), True
            if meeting is None and prefer_existing and recorded_at is None:
                ready = session.scalar(
                    select(Recording)
                    .where(
                        Recording.user_id == user_id,
                        Recording.sha256 == sha256,
                        Recording.size_bytes == size,
                        Recording.status == "ready",
                        ~select(Meeting.recording_id).where(Meeting.recording_id == Recording.id).exists(),
                    )
                    .order_by(Recording.created_at.desc(), Recording.id)
                    .limit(1)
                    .with_for_update()
                )
                if ready:
                    session.add(RecordingReuse(user_id=user_id, request_key=key, recording_id=ready.id))
                    return RecordingView.model_validate(ready), True
            row = Recording(
                user_id=user_id,
                request_key=key,
                sha256=sha256,
                size_bytes=size,
                recorded_at=recorded_at or now(),
                status="uploading",
            )
            session.add(row)
            session.flush()
            session.add(new_activity(row.id))
            if meeting is not None:
                row.title = meeting["title"]
                session.add(Meeting(recording_id=row.id, user_id=user_id, info=meeting))
        record_id = row.id
        if duration is not None:
            free.audio_budget(
                session,
                row,
                duration,
                meeting=meeting is not None,
                add_bytes=size if row.status == "upload_failed" else 0,
            )
            row.status = "uploading"
            row.duration_seconds = duration

    with Session(engine()) as session, session.begin():
        lock_user(session, user_id)
        row = session.scalar(select(Recording).where(Recording.id == record_id).with_for_update())
        if row is None or not can_process(session, user_id):
            raise HTTPException(409, "upload_cancelled")
        if row.status in ("uploading", "upload_failed"):
            try:
                storage.upload(row.object_key, file)
            except Exception:  # noqa: BLE001 - preserve the durable reservation after interrupted storage writes
                status, error = "upload_failed", "storage_unavailable"
            else:
                status, error = "queued", None
            activity = session.get_one(RecordingActivity, record_id, with_for_update=True)
            activity.sequence = revision(row, activity)
            row.status, row.error_code = status, error
            if status == "queued":
                free.stored(session, user_id, record_id)
                row.next_run_at = now()
                observe(activity, "queued")
            else:
                activity.sequence += 1
                free.settle(session, user_id, record_id, False)
        result = RecordingView.model_validate(row)
    if result.status == "upload_failed":
        raise HTTPException(503, "storage_unavailable")
    return result, False
