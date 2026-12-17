from uuid import UUID

import dramatiq
from dramatiq.brokers.redis import RedisBroker
from sqlalchemy import select
from sqlalchemy.orm import Session

from .config import settings
from .db import engine
from .meetings.models import Meeting
from .models import Notification, Recording
from .pipeline import process_with_task_count
from .technical import log

if not settings().desktop_dir:
    dramatiq.set_broker(RedisBroker(url=settings().redis_url.get_secret_value(), namespace="openlife"))


@dramatiq.actor(queue_name="audio", max_retries=0)
def health_probe():
    from redis import Redis

    with Redis.from_url(
        settings().redis_url.get_secret_value(), socket_timeout=2, socket_connect_timeout=2
    ) as redis:
        redis.set("openlife:health:worker", "1", ex=90)


@dramatiq.actor(queue_name="audio", max_retries=0, time_limit=3_600_000)
def process_audio(record_id: str):
    run_audio(record_id)


def run_audio(record_id: str):
    uid = UUID(record_id)
    status, error, tasks_created, user_id = None, None, 0, None
    try:
        with Session(engine()) as session, session.begin():
            result = process_with_task_count(session, uid)
            if result:
                status, error, tasks_created = result
                user_id = session.scalar(select(Recording.user_id).where(Recording.id == uid))
        if result:
            log("audio_attempt", status=result[0], error_code=result[1])
    except Exception:  # noqa: BLE001 - DB lease recovery replaces broker retries; no payload logging
        log("audio_transaction_failed")
        return
    if user_id is None:
        return
    if status == "ready":
        notify(uid, user_id, "conversation.ready", {"tasks_proposed": tasks_created})
        if tasks_created:
            notify(uid, user_id, "tasks.proposed", {"count": tasks_created})
    elif status == "failed":
        notify(uid, user_id, "conversation.failed", {"error_code": error})


def notify(recording_id: UUID, user_id, kind: str, payload: dict):
    try:
        with Session(engine()) as session, session.begin():
            corporate = session.get(Meeting, recording_id) is not None
            session.add(
                Notification(
                    user_id=user_id, kind=kind, payload={**payload, "recording_id": str(recording_id)}
                )
            )
        if corporate:
            return  # Meetings proposals are not forwarded to a personal webhook.
        from .webhook import deliver

        deliver(user_id, kind, {"recording_id": str(recording_id), **payload})
    except Exception:  # noqa: BLE001 - notifications are best-effort
        log("notify_failed", kind=kind)
