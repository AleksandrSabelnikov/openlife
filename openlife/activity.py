"""Durable phase observations. Only the recording transaction can publish an outcome."""

from dataclasses import dataclass
from uuid import UUID

from sqlalchemy import Engine, select
from sqlalchemy.orm import Session

from .models import Recording, RecordingActivity, now
from .schemas import ActivitySnapshot, ActivityStage, RecordingView

EVENT_LIMIT = 16


def new_activity(recording_id: UUID) -> RecordingActivity:
    return RecordingActivity(
        recording_id=recording_id,
        run_id=recording_id,
        generation=1,
        sequence=0,
        attempt=0,
        cancel_requested=False,
        events=[],
    )


def observe(row: RecordingActivity, stage: ActivityStage):
    """Caller holds the activity lock (or owns the newly inserted row)."""
    row.sequence += 1
    event = {"sequence": row.sequence, "stage": stage, "at": now().isoformat(), "attempt": row.attempt}
    row.events = [*row.events, event][-EVENT_LIMIT:]


def revision(record: Recording, row: RecordingActivity) -> int:
    # The retention scheduler can end an interrupted upload before there is any worker activity.
    return max(row.sequence, int(record.status == "upload_failed"))


def snapshot(record: Recording, row: RecordingActivity) -> ActivitySnapshot:
    return ActivitySnapshot(
        record=RecordingView.model_validate(record),
        run_id=row.run_id,
        generation=row.generation,
        sequence=revision(record, row),
        cancel_requested=row.cancel_requested,
        events=row.events,
    )


class Cancelled(Exception):
    """The current worker reached a cooperative cancellation point."""


@dataclass(frozen=True)
class Attempt:
    bind: Engine
    recording_id: UUID
    run_id: UUID
    number: int
    cancelled_at_start: bool

    @classmethod
    def start(cls, worker: Session, recording_id: UUID, run_id: UUID, previous_attempt: int):
        # The parent is already locked in worker. Never insert here, acquire a parent lock
        # from this connection, or hold the activity lock while calling a provider.
        bind = worker.get_bind().engine
        with Session(bind) as session, session.begin():
            row = session.get_one(RecordingActivity, recording_id, with_for_update=True)
            if (row.run_id, row.attempt) != (run_id, previous_attempt):
                # The original connection/claim was lost before this independent write.
                return None
            if not row.cancel_requested:
                row.started_at = row.started_at or now()
                row.attempt += 1  # Durable even if the worker dies before settling the recording.
                observe(row, "normalizing")
            return cls(bind, recording_id, row.run_id, row.attempt, row.cancel_requested)

    def query(self):
        # A disconnected/obsolete worker cannot report for a replacement attempt or generation.
        return select(RecordingActivity).where(
            RecordingActivity.recording_id == self.recording_id,
            RecordingActivity.run_id == self.run_id,
            RecordingActivity.attempt == self.number,
        )

    def checkpoint(self, stage: ActivityStage | None = None):
        with Session(self.bind) as session, session.begin():
            query = self.query()
            row = session.scalars(query.with_for_update() if stage else query).one()
            if row.cancel_requested:
                raise Cancelled
            if stage:
                observe(row, stage)

    def lock_for_outcome(self, worker: Session) -> RecordingActivity:
        # Taken last, in the *recording* transaction, through commit. A successful cancel
        # before this lock must roll back even a fully derived transcript.
        return worker.scalars(self.query().with_for_update().execution_options(populate_existing=True)).one()
