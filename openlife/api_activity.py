from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Header, HTTPException, Response
from sqlalchemy import select

from . import free
from .activity import observe, snapshot
from .auth import DB, Owner
from .meetings.models import Meeting
from .models import Recording, RecordingActivity, RecordingRetry, RecordingReuse, now
from .privacy import can_process, lock_user
from .schemas import ActivitySnapshot, RetryCommand, RunCommand

router = APIRouter(prefix="/api/v2/activity")
IdempotencyKey = Annotated[str, Header(min_length=1, max_length=120, pattern=r"^[A-Za-z0-9._-]+$")]


def owned_activity(user, condition):
    # One statement snapshot: never combine a terminal recording with another run's progress.
    return (
        select(Recording, RecordingActivity)
        .join(RecordingActivity, RecordingActivity.recording_id == Recording.id)
        .where(Recording.user_id == user, condition)
        .execution_options(populate_existing=True)
    )


def rows(session, query):
    pair = session.execute(query).one_or_none()
    if pair is None:
        raise HTTPException(404, "not_found")
    return pair


def lock_owned(session, query, table):
    if session.scalar(query.with_only_columns(Recording.id).with_for_update(of=table)) is None:
        raise HTTPException(404, "not_found")


@router.post("/receipt")
def receipt(
    idempotency_key: IdempotencyKey, user: Owner, session: DB, response: Response
) -> ActivitySnapshot:
    """Look up a v1 upload reservation without creating or replaying the upload."""
    direct = session.execute(owned_activity(user, Recording.request_key == idempotency_key)).one_or_none()
    if direct:
        return snapshot(*direct)
    alias_id = select(RecordingReuse.recording_id).where(
        RecordingReuse.user_id == user, RecordingReuse.request_key == idempotency_key
    )
    result = snapshot(*rows(session, owned_activity(user, Recording.id == alias_id.scalar_subquery())))
    response.headers["Preference-Applied"] = "return-existing"
    return result


@router.get("/{recording_id}")
def activity(recording_id: UUID, user: Owner, session: DB) -> ActivitySnapshot:
    return snapshot(*rows(session, owned_activity(user, Recording.id == recording_id)))


@router.post("/{recording_id}/cancel")
def cancel(recording_id: UUID, body: RunCommand, user: Owner, session: DB) -> ActivitySnapshot:
    """Request a stop at a worker checkpoint. Only the worker commits 'cancelled'."""
    query = owned_activity(user, Recording.id == recording_id)
    lock_owned(session, query, RecordingActivity)  # Never wait on the worker's recording lock.
    # PostgreSQL can follow an updated locked tuple but retain the *old* joined tuple
    # in the locking SELECT. Read both again after the lock in case completion won.
    record, row = rows(session, query)
    if row.run_id != body.run_id:
        raise HTTPException(409, "stale_run")
    if record.status not in ("queued", "cancelled"):
        raise HTTPException(409, "recording_not_cancellable")
    if record.status == "queued" and not row.cancel_requested:
        row.cancel_requested = True
        row.sequence += 1
    result = snapshot(record, row)
    session.commit()
    return result


def require_retryable(record, row, body):
    if body.run_id != row.run_id:
        raise HTTPException(409, "stale_run")
    if body.command_id in (body.run_id, record.id):
        raise HTTPException(409, "retry_command_conflict")
    if record.status not in ("failed", "cancelled"):
        raise HTTPException(409, "recording_not_retryable")


@router.post("/{recording_id}/retry")
def retry(recording_id: UUID, body: RetryCommand, user: Owner, session: DB) -> ActivitySnapshot:
    """Return the original acknowledgement on replay; GET activity for the live snapshot."""
    # Serialize command acceptance with other retries and consent revocation. Check eligibility
    # before taking the recording lock so a duplicate or premature retry won't wait for ASR.
    lock_user(session, user)
    query = owned_activity(user, Recording.id == recording_id)
    record, row = rows(session, query)
    accepted = session.get(RecordingRetry, (recording_id, body.command_id))
    if accepted is not None:
        if accepted.previous_run_id != body.run_id:
            raise HTTPException(409, "retry_command_conflict")
        return ActivitySnapshot.model_validate(accepted.snapshot)
    require_retryable(record, row, body)
    if not can_process(session, user):
        raise HTTPException(403, "processing_consent_required")

    # Same order as ingestion, purge and worker settlement: parent, then activity.
    lock_owned(session, query, Recording)
    record, row = rows(session, query.with_for_update(of=RecordingActivity))
    require_retryable(record, row, body)
    record.status, record.error_code, record.attempts, record.next_run_at = "queued", None, 0, now()
    if free.cloud():
        from sqlalchemy import text

        amount = session.scalar(
            text("SELECT amount FROM free_usage WHERE owner=:u AND resource=:r AND operation=:k"),
            {"u": user, "r": free.AUDIO, "k": str(record.id)},
        )
        if amount is None:
            raise HTTPException(409, "duration_unavailable_for_retry")
        free.audio_budget(
            session, record, int(amount), meeting=session.get(Meeting, record.id) is not None, add_bytes=0
        )
    row.run_id, row.generation = body.command_id, row.generation + 1
    row.started_at, row.finished_at = None, None
    row.sequence, row.attempt, row.cancel_requested, row.events = 0, 0, False, []
    observe(row, "queued")
    result = snapshot(record, row)
    session.add(
        RecordingRetry(
            recording_id=recording_id,
            command_id=body.command_id,
            previous_run_id=body.run_id,
            snapshot=result.model_dump(mode="json"),
        )
    )
    session.commit()
    return result
