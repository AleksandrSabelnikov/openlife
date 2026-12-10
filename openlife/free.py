"""Free deployment policy and quota reservations in the service's own PostgreSQL."""

from contextlib import contextmanager
from contextvars import ContextVar
from datetime import timedelta
from hashlib import sha256
from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import text
from sqlalchemy.orm import Session

from .config import settings
from .db import engine
from .models import now

AUDIO = "transcription_seconds_monthly"
PROTOCOL = "protocol_generations_monthly"
AI = "ai_requests_monthly"
STORAGE = "storage_bytes"
MAX = "max_recording_seconds"
RESOURCES = (AUDIO, PROTOCOL, AI, STORAGE, MAX)
request_key = ContextVar("usage_key", default=None)
token_counts = ContextVar("provider_usage", default=None)


class OperationContext:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        key = None
        if scope["type"] == "http":
            value = dict(scope["headers"]).get(b"idempotency-key")
            if value:
                key = sha256(scope["path"].encode() + b"\0" + value).hexdigest()
        token = request_key.set(key)
        try:
            await self.app(scope, receive, send)
        finally:
            request_key.reset(token)


def cloud():
    return settings().deployment_mode == "cloud"


def period():
    today = now().date().replace(day=1)
    return today, (today + timedelta(days=32)).replace(day=1)


def lock(db, owner):
    db.execute(text("SELECT pg_advisory_xact_lock(hashtextextended(:k, 0))"), {"k": "free:" + str(owner)})


def limits(db, owner):
    values = {k: getattr(settings(), "free_" + k) for k in RESOURCES}
    for who in (None, owner):
        for (data,) in db.execute(
            text("""SELECT data FROM free_policy_events WHERE owner IS NOT DISTINCT FROM
            CAST(:who AS uuid) AND action='limits' ORDER BY id"""),
            {"who": who},
        ):
            values.update(data)
    for data, created in db.execute(
        text("""SELECT data,created FROM free_policy_events WHERE owner=:who AND action='grant'
        AND expires>CURRENT_TIMESTAMP"""),
        {"who": owner},
    ):
        for k, v in data.items():
            if k == STORAGE or created.date() >= period()[0]:
                values[k] += v
    return values


def totals(db, owner):
    rows = db.execute(
        text("""SELECT resource,state,sum(amount) AS n FROM free_usage WHERE owner=:u
        AND period=:p AND state IN ('reserved','committed') GROUP BY resource,state"""),
        {"u": owner, "p": period()[0]},
    )
    used, reserved = {}, {}
    for resource, state, n in rows:
        (used if state == "committed" else reserved)[resource] = int(n)
    used[STORAGE] = int(
        db.scalar(
            text(
                "SELECT coalesce(sum(size_bytes),0) FROM recordings WHERE user_id=:u AND status NOT IN ('uploading','upload_failed')"
            ),
            {"u": owner},
        )
    )
    reserved[STORAGE] = int(
        db.scalar(
            text(
                "SELECT coalesce(sum(size_bytes),0) FROM recordings WHERE user_id=:u AND status='uploading'"
            ),
            {"u": owner},
        )
    )
    reserved[STORAGE] += int(
        db.scalar(
            text("SELECT coalesce(sum(storage_bytes),0) FROM object_deletions WHERE storage_owner=:u"),
            {"u": owner},
        )
    )
    return used, reserved


def reject(resource):
    raise HTTPException(
        429,
        {
            "code": "free_limit_reached",
            "resource": resource,
            "resets_at": None if resource in (STORAGE, MAX) else period()[1].isoformat(),
        },
    )


def reserve(db, owner, resource, operation, amount=1):
    if not cloud():
        return
    assert amount >= 0 and resource in (AUDIO, PROTOCOL, AI, STORAGE)
    lock(db, owner)
    params = {"u": owner, "r": resource, "k": str(operation), "n": amount, "p": period()[0], "t": now()}
    state = db.scalar(
        text("SELECT state FROM free_usage WHERE owner=:u AND resource=:r AND operation=:k"), params
    )
    if state in ("committed", "reserved"):
        return
    used, pending = totals(db, owner)
    # Storage uses the object gauge (including pending writes/deletes).
    # audio_budget already included the new reservation in that gauge.
    if (
        resource != STORAGE
        and used.get(resource, 0) + pending.get(resource, 0) + amount > limits(db, owner)[resource]
    ):
        reject(resource)
    db.execute(
        text("""INSERT INTO free_usage (owner,resource,operation,amount,period,state,created,updated)
        VALUES (:u,:r,:k,:n,:p,'reserved',:t,:t) ON CONFLICT (owner,resource,operation)
        DO UPDATE SET period=:p,amount=:n,state='reserved',updated=:t"""),
        params,
    )


def settle(db, owner, operation, success):
    if cloud():
        db.execute(
            text("""UPDATE free_usage SET state=:s,updated=:t WHERE owner=:u AND operation=:k
            AND state='reserved'"""),
            {"s": "committed" if success else "released", "t": now(), "u": owner, "k": str(operation)},
        )


def audio_budget(db, row, duration, *, meeting, add_bytes):
    if not cloud():
        return
    # Keep admission atomic across users for the global queue cap.
    db.execute(text("SELECT pg_advisory_xact_lock(83010118)"))
    lock(db, row.user_id)
    cap = limits(db, row.user_id)
    if duration > min(cap[MAX], settings().max_audio_seconds):
        reject(MAX)
    used, pending = totals(db, row.user_id)
    if used[STORAGE] + pending.get(STORAGE, 0) + add_bytes > cap[STORAGE]:
        reject(STORAGE)
    cfg = controls(db)
    if cfg["monthly_audio_budget"] is not None:
        consumed = int(
            db.scalar(
                text("""SELECT coalesce(sum(amount),0) FROM free_usage
            WHERE period=:p AND resource=:r AND state IN ('committed','reserved')
            AND NOT (owner=:u AND operation=:k)"""),
                {"p": period()[0], "r": AUDIO, "u": row.user_id, "k": str(row.id)},
            )
        )
        if consumed + duration > cfg["monthly_audio_budget"]:
            reject("cloud_audio_budget")
    if (
        db.scalar(
            text("SELECT count(*) FROM recordings WHERE status IN ('queued','uploading') AND id<>:id"),
            {"id": row.id},
        )
        >= cfg["pending_jobs"]
    ):
        raise HTTPException(429, "queue_capacity_reached")
    reserve(db, row.user_id, AUDIO, row.id, duration)
    reserve(db, row.user_id, STORAGE, row.id, row.size_bytes)
    if meeting:
        reserve(db, row.user_id, PROTOCOL, row.id)


def stored(db, owner, record_id, removed=False):
    if cloud():
        db.execute(
            text("""UPDATE free_usage SET state=:s,updated=:t WHERE owner=:u AND operation=:k
            AND resource=:r AND state=:old"""),
            {
                "s": "removed" if removed else "committed",
                "t": now(),
                "u": owner,
                "k": str(record_id),
                "r": STORAGE,
                "old": "committed" if removed else "reserved",
            },
        )


@contextmanager
def ai_request(owner):
    if not cloud():
        yield
        return
    key = "ai:" + (request_key.get() or str(uuid4()))
    with Session(engine()) as db, db.begin():
        lock(db, owner)
        if db.scalar(
            text("SELECT state FROM free_usage WHERE owner=:u AND resource=:r AND operation=:k"),
            {"u": owner, "r": AI, "k": key},
        ) in ("reserved", "committed"):
            raise HTTPException(409, "ai_operation_already_accepted")
        reserve(db, owner, AI, key)
    success = False
    counts = {}
    marker = token_counts.set(counts)
    try:
        yield
        success = True
    finally:
        token_counts.reset(marker)
        with Session(engine()) as db, db.begin():
            if counts:
                db.execute(
                    text("""UPDATE free_usage SET prompt_tokens=:prompt_tokens,completion_tokens=:completion_tokens
                    WHERE owner=:u AND resource=:r AND operation=:k"""),
                    {**counts, "u": owner, "r": AI, "k": key},
                )
            settle(db, owner, key, success)


def usage(db, owner):
    if not cloud():
        return {"mode": "community", "plan": None}
    used, pending = totals(db, owner)
    cap = limits(db, owner)
    return {
        "mode": "cloud",
        "plan": "free",
        "resets_at": period()[1],
        "limits": cap,
        "used": used,
        "reserved": pending,
        "remaining": {k: max(0, n - used.get(k, 0) - pending.get(k, 0)) for k, n in cap.items() if k != MAX},
    }


def controls(db):
    cfg = settings()
    result = {
        "registration": cfg.allow_registration,
        "pending_jobs": cfg.cloud_max_pending_jobs,
        "parallel_jobs": cfg.cloud_parallel_jobs,
        "monthly_audio_budget": cfg.cloud_audio_budget_seconds_monthly,
    }
    if cloud():
        for (data,) in db.execute(
            text("SELECT data FROM free_policy_events WHERE action='controls' ORDER BY id")
        ):
            result.update(data)
    result["registration"] = cfg.allow_registration and result["registration"]
    return result


def worker_slot(db):
    if not cloud():
        return True
    return any(
        db.scalar(text("SELECT pg_try_advisory_xact_lock(83010120,:slot)"), {"slot": i})
        for i in range(controls(db)["parallel_jobs"])
    )


def recover(db):
    if cloud():
        db.execute(
            text("""UPDATE free_usage u SET state='released',updated=CURRENT_TIMESTAMP
            WHERE state='reserved' AND
            ((resource=:ai AND updated < CURRENT_TIMESTAMP - interval '1 hour') OR
             (resource<>:ai AND NOT EXISTS (SELECT 1 FROM recordings r WHERE r.id::text=u.operation
              AND r.user_id=u.owner AND r.status IN ('queued','uploading'))))"""),
            {"ai": AI},
        )
