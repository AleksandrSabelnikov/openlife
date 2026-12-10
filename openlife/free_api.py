import json
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field
from sqlalchemy import delete, select, text, update

from . import free
from .auth import DB, Owner
from .models import Login, User, now
from .models_v2 import AccessGrant

router = APIRouter(prefix="/api/v2")


def operator(db, actor):
    if not db.get(User, actor).is_admin:
        raise HTTPException(403, "admin_required")
    if not free.cloud():
        raise HTTPException(409, "cloud_mode_required")


@router.get("/usage")
def my_usage(user: Owner, session: DB):
    return free.usage(session, user)


@router.get("/admin/free")
def dashboard(user: Owner, session: DB, owner: UUID | None = None):
    operator(session, user)
    if owner and not session.get(User, owner):
        raise HTTPException(404, "not_found")
    events = (
        session.execute(
            text("""SELECT id,actor,owner,action,data,reason,created,expires FROM free_policy_events
        WHERE CAST(:u AS uuid) IS NULL OR owner=:u ORDER BY id DESC LIMIT 50"""),
            {"u": owner},
        )
        .mappings()
        .all()
    )
    resources = (
        session.execute(
            text("""SELECT resource,state,sum(amount) AS amount,count(*) AS operations,
        sum(prompt_tokens) AS prompt_tokens,sum(completion_tokens) AS completion_tokens FROM free_usage
        WHERE period=:p AND (CAST(:u AS uuid) IS NULL OR owner=:u) GROUP BY resource,state"""),
            {"p": free.period()[0], "u": owner},
        )
        .mappings()
        .all()
    )
    return {
        "resources": [dict(r) for r in resources],
        "controls": free.controls(session),
        "limits": free.limits(session, owner),
        "usage": free.usage(session, owner) if owner else None,
        "audit": [dict(e) for e in events],
    }


class Change(BaseModel):
    model_config = ConfigDict(extra="forbid")
    owner: UUID | None = None
    action: Literal["grant", "limits", "block", "unblock", "controls"]
    reason: str = Field(min_length=1, max_length=240)
    data: dict = Field(default_factory=dict, max_length=5)
    expires: AwareDatetime | None = None


@router.post("/admin/free")
def configure(body: Change, user: Owner, session: DB):
    operator(session, user)
    target = (
        session.scalar(select(User).where(User.id == body.owner).with_for_update(key_share=True))
        if body.owner
        else None
    )
    if body.owner and not target:
        raise HTTPException(404, "not_found")
    action, data = body.action, body.data
    if not body.reason.strip() or (body.expires is not None and action != "grant"):
        raise HTTPException(422, "invalid_policy")
    if action in ("limits", "grant"):
        if not data or any(
            k not in free.RESOURCES or type(v) is not int or not 0 <= v <= 2**48 for k, v in data.items()
        ):
            raise HTTPException(422, "invalid_limits")
        if action == "grant" and (
            not target
            or not body.expires
            or body.expires <= now()
            or min(data.values()) < 1
            or free.MAX in data
        ):
            raise HTTPException(422, "invalid_grant")
        if free.MAX in data and not 1 <= data[free.MAX] <= 7200:
            raise HTTPException(422, "invalid_duration_limit")
    elif action == "controls":
        if (
            target
            or not data
            or set(data) - {"registration", "pending_jobs", "parallel_jobs", "monthly_audio_budget"}
            or (
                "monthly_audio_budget" in data
                and data["monthly_audio_budget"] is not None
                and (
                    type(data["monthly_audio_budget"]) is not int
                    or not 0 <= data["monthly_audio_budget"] <= 2**48
                )
            )
            or (
                "parallel_jobs" in data
                and (type(data["parallel_jobs"]) is not int or not 1 <= data["parallel_jobs"] <= 32)
            )
            or ("registration" in data and type(data["registration"]) is not bool)
            or (
                "pending_jobs" in data
                and (type(data["pending_jobs"]) is not int or not 1 <= data["pending_jobs"] <= 1000)
            )
        ):
            raise HTTPException(422, "invalid_controls")
    else:
        if not target or target.is_admin or data:
            raise HTTPException(422, "invalid_account_action")
        target.blocked = action == "block"
        if target.blocked:
            session.execute(delete(Login).where(Login.user_id == body.owner))
            session.execute(update(AccessGrant).where(AccessGrant.user_id == body.owner).values(revoked=True))
            session.execute(
                text("""UPDATE recording_activity SET cancel_requested=true,sequence=sequence+1
                WHERE recording_id IN (SELECT id FROM recordings WHERE user_id=:u AND status='queued')"""),
                {"u": body.owner},
            )
    session.execute(
        text("""INSERT INTO free_policy_events(actor,owner,action,data,reason,created,expires)
        VALUES(:a,:u,:op,CAST(:d AS jsonb),:r,:t,:e)"""),
        {
            "a": user,
            "u": body.owner,
            "op": action,
            "d": json.dumps(data),
            "r": body.reason.strip(),
            "t": now(),
            "e": body.expires,
        },
    )
    session.commit()
    return {"status": "saved"}
