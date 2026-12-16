import logging
import time
from datetime import timedelta

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from . import free, storage
from .db import engine
from .models import CalendarEvent, Notification, ObjectDeletion, Recording, ReminderPause, now
from .privacy import enforce_retention
from .technical import log
from .worker import health_probe, process_audio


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
            if job.storage_owner and job.storage_bytes:
                free.stored(session, job.storage_owner, job.object_key.rsplit("/", 1)[-1], removed=True)
            session.delete(job)


def main():
    logging.basicConfig(level=logging.INFO)
    while True:
        for operation in (dispatch, delete_objects, enforce_retention, free.recover):
            try:
                with Session(engine()) as session, session.begin():
                    result = operation(session)
                # Publish only after releasing the row lock that the worker must acquire.
                for record_id in result or []:
                    process_audio.send(record_id)
            except Exception:  # noqa: BLE001 - scheduler must survive an unavailable dependency
                log("scheduler_operation_failed", operation=operation.__name__)
        try:
            from redis import Redis

            from .config import settings

            with Redis.from_url(
                settings().redis_url.get_secret_value(), socket_timeout=2, socket_connect_timeout=2
            ) as redis:
                redis.set("openlife:health:scheduler", "1", ex=30)
                if redis.set("openlife:calendar:cleanup", "1", ex=3600, nx=True):
                    with Session(engine()) as db, db.begin():
                        cutoff = now() - timedelta(days=1)
                        db.execute(delete(ReminderPause).where(ReminderPause.until <= now()))
                        db.execute(delete(CalendarEvent).where(CalendarEvent.starts < cutoff))
                        db.execute(
                            delete(Notification).where(
                                Notification.kind == "calendar.upcoming", Notification.created_at < cutoff
                            )
                        )
                if redis.set("openlife:health:probe-sent", "1", ex=45, nx=True):
                    health_probe.send()
        except Exception:  # noqa: BLE001 - optional health reporting must not stop scheduled work
            log("scheduler_heartbeat_unavailable")
        time.sleep(3)


if __name__ == "__main__":
    main()
