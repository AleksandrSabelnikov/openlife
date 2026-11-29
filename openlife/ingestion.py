from pathlib import Path

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from . import storage
from .activity import new_activity, observe, revision
from .db import engine
from .models import Recording, RecordingActivity, RecordingReuse, now
from .privacy import can_process, lock_user
from .schemas import RecordingView


def ingest(user_id, key, file: Path, size: int, sha256: str, recorded_at, prefer_existing=False):
    # Reserve the object key durably before contacting S3 so every attempted upload can be purged.
    with Session(engine()) as session, session.begin():
        lock_user(session, user_id)
        if not can_process(session, user_id):
            raise HTTPException(403, "processing_consent_required")
        # Every binding (original reservation or alias) is made under the same owner lock.
        alias = session.scalar(
            select(Recording)
            .join(RecordingReuse)
            .where(RecordingReuse.user_id == user_id, RecordingReuse.request_key == key)
        )
        if alias:
            if alias.sha256 != sha256 or alias.size_bytes != size or recorded_at is not None:
                raise HTTPException(409, "idempotency_key_conflict")
            return RecordingView.model_validate(alias), True
        row = session.scalar(
            select(Recording).where(Recording.user_id == user_id, Recording.request_key == key)
        )
        if row:
            if row.sha256 != sha256 or (recorded_at is not None and row.recorded_at != recorded_at):
                raise HTTPException(409, "idempotency_key_conflict")
            if row.status not in ("uploading", "upload_failed"):
                return RecordingView.model_validate(row), False
        else:
            if prefer_existing and recorded_at is None:
                ready = session.scalar(
                    select(Recording)
                    .where(
                        Recording.user_id == user_id,
                        Recording.sha256 == sha256,
                        Recording.size_bytes == size,
                        Recording.status == "ready",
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
        record_id = row.id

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
                row.next_run_at = now()
                observe(activity, "queued")
            else:
                activity.sequence += 1
        result = RecordingView.model_validate(row)
    if result.status == "upload_failed":
        raise HTTPException(503, "storage_unavailable")
    return result, False
