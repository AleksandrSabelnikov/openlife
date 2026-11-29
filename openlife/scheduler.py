import logging
import time
from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import storage
from .db import engine
from .models import ObjectDeletion, Recording, now
from .privacy import enforce_retention
from .technical import log
from .worker import process_audio


def dispatch(session: Session):
    queued = session.scalars(
        select(Recording)
        .where(Recording.status == "queued", Recording.next_run_at <= now())
        .order_by(Recording.next_run_at)
        .limit(16)
        .with_for_update(skip_locked=True)
    )
    jobs = []
    for record in queued:
        record.next_run_at = now() + timedelta(minutes=2)
        jobs.append(str(record.id))
    return jobs


def delete_objects(session: Session):
    jobs = session.scalars(
        select(ObjectDeletion)
        .where(ObjectDeletion.next_run_at <= now())
        .order_by(ObjectDeletion.next_run_at)
        .limit(20)
        .with_for_update(skip_locked=True)
    ).all()
    for job in jobs:
        try:
            storage.delete(job.object_key)
        except Exception:  # noqa: BLE001 - preserve deletion intent on storage outage
            job.next_run_at = now() + timedelta(minutes=2)
            log("object_delete_retry")
        else:
            session.delete(job)


def main():
    logging.basicConfig(level=logging.INFO)
    while True:
        for operation in (dispatch, delete_objects, enforce_retention):
            try:
                with Session(engine()) as session, session.begin():
                    result = operation(session)
                # Publish only after releasing the row lock that the worker must acquire.
                for record_id in result or []:
                    process_audio.send(record_id)
            except Exception:  # noqa: BLE001 - scheduler must survive an unavailable dependency
                log("scheduler_operation_failed", operation=operation.__name__)
        time.sleep(3)


if __name__ == "__main__":
    main()
