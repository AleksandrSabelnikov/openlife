"""Account lifecycle, verified password recovery and sessions."""

import secrets
from datetime import timedelta
from uuid import UUID

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field, model_validator
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from . import free, mail, otp
from .auth import DB, LoginSession, Owner, digest, passwords, verify
from .config import settings
from .models import EmailOtp, Login, PasswordReset, Recording, User, now
from .privacy import lock_user, purge
from .schemas import OtpRequest

router = APIRouter(prefix="/api/v1")


class ResetRequest(BaseModel):
    email: str = Field(max_length=254, pattern=r"^[^\s@]+@[^\s@]+\.[^\s@]+$")


class ResetApply(BaseModel):
    token: str = Field(min_length=32, max_length=128)
    password: str = Field(min_length=8, max_length=256)


class ResetVerify(ResetRequest):
    code: str = Field(pattern=r"^[0-9]{6}$")


class ChangePassword(BaseModel):
    current: str = Field(min_length=1, max_length=256)
    password: str = Field(min_length=8, max_length=256)

    @model_validator(mode="after")
    def not_same(self):
        if self.current == self.password:
            raise ValueError("new password must differ")
        return self


class ProfileUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=80, pattern=r"\S")


class OnboardingUpdate(BaseModel):
    step: int = Field(ge=0, le=4)


def user_agent_of(request: Request) -> str:
    value = (request.headers.get("user-agent") or "")[:200]
    return value or None


def issue_login(session: Session, user_id: UUID, request: Request) -> str:
    # Same token shape as auth.issue; records when/where the session started.
    token = secrets.token_urlsafe(32)
    session.add(
        Login(
            token_hash=digest(token),
            user_id=user_id,
            expires_at=now() + timedelta(hours=settings().session_hours),
            created_at=now(),
            user_agent=user_agent_of(request),
        )
    )
    return token


@router.post("/auth/otp", status_code=202)
def otp_send(body: OtpRequest, session: DB):
    """Issue a six-digit code by e-mail.

    The response is an empty 202 whether or not the address is registered, so
    the endpoint cannot be used for account enumeration. Only explicitly configured local test
    stacks may return the code without SMTP.
    """
    if body.purpose == "register" and not free.controls(session)["registration"]:
        raise HTTPException(403, "registration_disabled")
    code = otp.issue(session, body.email, body.purpose)
    session.commit()
    if code is None:
        return Response(status_code=202)
    return {"code": code}


@router.post("/auth/reset/verify")
def verify_reset(body: ResetVerify, session: DB, response: Response):
    """Exchange the e-mail challenge for a short-lived, single-use reset token."""
    try:
        otp.verify(session, body.email, "reset", body.code)
    except HTTPException:
        session.commit()  # Keep the challenge's failed-attempt count.
        raise
    user = session.scalar(select(User).where(User.email == body.email.casefold()))
    if user is None:
        raise HTTPException(409, "otp_invalid")
    token = secrets.token_urlsafe(32)
    session.add(
        PasswordReset(token_hash=digest(token), user_id=user.id, expires_at=now() + timedelta(minutes=10))
    )
    session.commit()
    response.headers["Cache-Control"] = "no-store"
    return {"reset_token": token}


@router.post("/auth/reset")
def reset(body: ResetApply, session: DB):
    row = session.scalar(
        select(PasswordReset).where(PasswordReset.token_hash == digest(body.token)).with_for_update()
    )
    if row is None or row.used_at is not None or row.expires_at <= now():
        raise HTTPException(409, "reset_link_invalid")
    user = session.get(User, row.user_id)
    if user is None:
        raise HTTPException(409, "reset_link_invalid")
    user.password_hash = passwords.hash(body.password)
    row.used_at = now()
    session.execute(delete(Login).where(Login.user_id == user.id))
    session.commit()
    if mail.configured():
        try:
            mail.send(
                user.email,
                "OpenLife: пароль изменён",
                "Пароль вашей учётной записи изменён. Если это были не вы, восстановите доступ и смените пароль ещё раз.",
            )
        except OSError:
            pass  # best-effort notification
    return {"status": "reset"}


@router.post("/auth/change-password")
def change_password(body: ChangePassword, current: LoginSession, session: DB):
    verify(session, session.get(User, current.user_id).email, body.current)
    user = session.get(User, current.user_id)
    user.password_hash = passwords.hash(body.password)
    session.commit()
    return {"status": "changed"}


@router.get("/auth/sessions")
def sessions(current: LoginSession, session: DB):
    rows = session.scalars(
        select(Login).where(Login.user_id == current.user_id).order_by(Login.created_at.desc())
    )
    return [
        {
            "created_at": row.created_at,
            "user_agent": row.user_agent,
            "expires_at": row.expires_at,
            "current": row.token_hash == current.token_hash,
        }
        for row in rows
    ]


@router.post("/auth/logout-all")
def logout_all(current: LoginSession, session: DB):
    session.execute(
        delete(Login).where(Login.user_id == current.user_id, Login.token_hash != current.token_hash)
    )
    session.commit()
    return {"status": "logged_out"}


@router.get("/settings/profile")
def profile(user: Owner, session: DB):
    row = session.get(User, user)
    return {
        "id": row.id,
        "name": row.name,
        "email": row.email,
        "is_admin": row.is_admin,
        "onboarding": row.onboarding,
        "email_verified": row.email_verified,
    }


@router.get("/auth/export.zip")
def export_account(user: Owner):
    from .account_export import archive

    return archive(user)


@router.put("/settings/profile")
def update_profile(body: ProfileUpdate, user: Owner, session: DB):
    lock_user(session, user)
    row = session.get(User, user)
    row.name = body.name
    session.commit()
    return profile(user, session)


@router.put("/settings/onboarding")
def onboarding(body: OnboardingUpdate, user: Owner, session: DB):
    lock_user(session, user)
    row = session.get(User, user)
    row.onboarding = body.step
    session.commit()
    return {"onboarding": row.onboarding}


@router.delete("/auth/account", status_code=204)
def delete_account(current: LoginSession, session: DB):
    lock_user(session, current.user_id)
    while purge(session, Recording.user_id == current.user_id):
        session.flush()
    session.execute(delete(Login).where(Login.user_id == current.user_id))
    row = session.get(User, current.user_id)
    session.execute(delete(EmailOtp).where(EmailOtp.email == row.email))
    session.delete(row)
    session.commit()
    return Response(status_code=204)
