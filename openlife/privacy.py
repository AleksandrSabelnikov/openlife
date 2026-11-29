import hashlib
from datetime import timedelta

from sqlalchemy import delete, func, select, text, update
from sqlalchemy.orm import Session

from .config import settings
from .models import Consent, Login, ObjectDeletion, Recording, RetentionPolicy, User, now


def policy_version():
    cfg = settings()
    if cfg.embedding_provider == "local":
        return "001-local"
    scope = hashlib.sha256(f"{cfg.compatible_url}|{cfg.embedding_model}".encode()).hexdigest()[:16]
    return f"001-external-{scope}"


def lock_user(session: Session, user_id):
    return session.scalar(select(User.id).where(User.id == user_id).with_for_update())


def can_process(session: Session, user_id) -> bool:
    consent = session.get(Consent, user_id)
    return bool(consent and consent.version == policy_version() and consent.accepted)


def purge(session: Session, *conditions, limit: int = 100, skip_locked: bool = False) -> int:
    recordings = session.scalars(
        select(Recording)
        .where(*conditions)
        .order_by(Recording.id)
        .limit(limit)
        .with_for_update(skip_locked=skip_locked)
    ).all()
    for record in recordings:
        session.add(ObjectDeletion(object_key=record.object_key))
        session.add(ObjectDeletion(object_key=f"recordings/{record.user_id}/{record.id}/peaks.json"))
        session.delete(record)
    return len(recordings)


def enforce_retention(session: Session):
    # Retention is measured from ingestion, not user-supplied recording time.
    expired = (
        select(RetentionPolicy.user_id)
        .where(
            RetentionPolicy.user_id == Recording.user_id,
            Recording.created_at + RetentionPolicy.days * text("interval '1 day'") <= func.now(),
        )
        .exists()
    )
    purge(session, expired, skip_locked=True)
    session.execute(
        update(Recording)
        .where(Recording.status == "uploading", Recording.next_run_at < now() - timedelta(hours=1))
        .values(status="upload_failed", error_code="upload_interrupted")
    )
    session.execute(delete(Login).where(Login.expires_at <= now()))
