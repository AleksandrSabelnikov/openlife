from typing import Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException, Response
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field
from sqlalchemy import select

from .auth import DB, LoginSession, Owner
from .models import Login, now
from .models_v2 import CaptureDevice
from .privacy import lock_user

router = APIRouter()


class Registration(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    label: str = Field(min_length=1, max_length=80)
    platform: Literal["web", "ios", "android", "desktop"]


def public(row, current):
    return {
        "id": row.id,
        "label": row.label,
        "platform": row.platform,
        "created_at": row.created_at,
        "current": row.login_hash == current.token_hash,
    }


class DeviceView(BaseModel):
    id: UUID
    label: str
    platform: Literal["web", "ios", "android", "desktop"]
    created_at: AwareDatetime
    current: bool


@router.get("/devices", response_model=list[DeviceView])
def devices(current: LoginSession, session: DB):
    query = (
        select(CaptureDevice)
        .join(Login, Login.token_hash == CaptureDevice.login_hash)
        .where(
            CaptureDevice.user_id == current.user_id,
            Login.user_id == current.user_id,
            Login.expires_at > now(),
        )
        .order_by(CaptureDevice.created_at.desc())
    )
    return [public(row, current) for row in session.scalars(query)]


@router.put("/devices/current", response_model=DeviceView)
def register(body: Registration, current: LoginSession, session: DB):
    lock_user(session, current.user_id)
    row = session.scalar(
        select(CaptureDevice).where(
            CaptureDevice.login_hash == current.token_hash, CaptureDevice.user_id == current.user_id
        )
    )
    if row is None:
        row = CaptureDevice(user_id=current.user_id, login_hash=current.token_hash)
        session.add(row)
    row.label, row.platform = body.label, body.platform
    session.flush()
    result = public(row, current)
    session.commit()
    return result


@router.delete("/devices/{ident}", status_code=204)
def revoke(ident: UUID, user: Owner, session: DB):
    lock_user(session, user)
    login = session.scalar(
        select(Login)
        .join(CaptureDevice, Login.token_hash == CaptureDevice.login_hash)
        .where(CaptureDevice.id == ident, CaptureDevice.user_id == user, Login.user_id == user)
    )
    if login is None:
        raise HTTPException(404, "not_found")
    session.delete(login)  # all REST/WS credentials for this login are invalid, label cascades
    session.commit()
    return Response(status_code=204)
