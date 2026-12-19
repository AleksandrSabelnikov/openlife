import hashlib
from datetime import timedelta

from sqlalchemy import delete, func, select, text, update
from sqlalchemy.orm import Session

from .config import settings
from .models import ChatTurn, Consent, Login, ObjectDeletion, Recording, RetentionPolicy, User, now


def policy_version():
    cfg = settings()
    model = "" if cfg.embedding_provider == "local" else cfg.embedding_model
    scope = hashlib.sha256(f"{cfg.compatible_url}|{model}".encode()).hexdigest()[:16]
    return f"001-external-{scope}"


def lock_user(session: Session, user_id):
    # Serialize owner mutations without waiting on the KEY SHARE lock that
    # PostgreSQL takes when a worker inserts a derived row with a user FK.
    return session.scalar(select(User.id).where(User.id == user_id).with_for_update(key_share=True))


def can_process(session: Session, user_id) -> bool:
    consent = session.get(Consent, user_id)
    return bool(consent and consent.version == policy_version() and consent.accepted)


def purge(session: Session, *conditions, limit: int = 100, skip_locked: bool = False) -> int:
    from . import free

    recordings = session.scalars(
        select(Recording)
        .where(*conditions)
        .order_by(Recording.id)
        .limit(limit)
        .with_for_update(skip_locked=skip_locked)
    ).all()
    for record in recordings:
        session.execute(
            delete(ChatTurn).where(
                ChatTurn.user_id == record.user_id,
                ChatTurn.claims.contains([{"source": {"recording_id": str(record.id)}}]),
            )
        )
        free.settle(session, record.user_id, record.id, False)
        session.add(
            ObjectDeletion(
                object_key=record.object_key, storage_owner=record.user_id, storage_bytes=record.size_bytes
            )
        )
        session.add(ObjectDeletion(object_key=f"recordings/{record.user_id}/{record.id}/peaks.json"))
        session.delete(record)
    return len(recordings)


def enforce_retention(session: Session) -> int:
    # Retention is measured from ingestion, not user-supplied recording time.
    expired = (
        select(RetentionPolicy.user_id)
        .where(
            RetentionPolicy.user_id == Recording.user_id,
            Recording.created_at + RetentionPolicy.days * text("interval '1 day'") <= func.now(),
        )
        .exists()
    )
    purged = purge(session, expired, skip_locked=True)
    session.execute(
        update(Recording)
        .where(Recording.status == "uploading", Recording.next_run_at < now() - timedelta(hours=1))
        .values(status="upload_failed", error_code="upload_interrupted")
    )
    session.execute(delete(Login).where(Login.expires_at <= now()))
    return purged
