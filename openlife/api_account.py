"""Account lifecycle: password recovery, sessions, profile, onboarding, deletion.

Self-hosted mechanism (documented in README): without SMTP the reset request
returns the one-time token in the response body, and the first registered user
becomes the operator (``is_admin``).
"""

import secrets
from datetime import timedelta
from uuid import UUID

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field, model_validator
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from . import mail
from .auth import DB, LoginSession, Owner, digest, passwords, verify
from .config import settings
from .models import Login, PasswordReset, User, now
from .privacy import lock_user, purge

router = APIRouter(prefix="/api/v1")


class ResetRequest(BaseModel):
    email: str = Field(max_length=254, pattern=r"^[^\s@]+@[^\s@]+\.[^\s@]+$")


class ResetApply(BaseModel):
    token: str = Field(min_length=32, max_length=128)
    password: str = Field(min_length=12, max_length=256)


class ChangePassword(BaseModel):
    current: str = Field(min_length=1, max_length=256)
    password: str = Field(min_length=12, max_length=256)

    @model_validator(mode="after")
    def not_same(self):
        if self.current == self.password:
            raise ValueError("new password must differ")
        return self


class VerifyEmail(BaseModel):
    token: str = Field(min_length=32, max_length=128)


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


@router.post("/auth/forgot", status_code=202)
def forgot(body: ResetRequest, session: DB, request: Request):
    user = session.scalar(select(User).where(User.email == body.email.casefold()))
    if user is not None:
        token = secrets.token_urlsafe(32)
        session.add(
            PasswordReset(
                token_hash=digest(token),
                user_id=user.id,
                expires_at=now() + timedelta(hours=1),
            )
        )
        session.commit()
        if mail.configured():
            link = f"{settings().public_url}/reset-password?token={token}"
            try:
                mail.send(user.email, "OpenLife: сброс пароля", f"Ссылка (1 час): {link}")
            except OSError:
                pass  # e-mail is best-effort; the user can retry
        else:
            # Documented self-hosted mode: the requester receives the link directly.
            return {"reset_token": token}
    return Response(status_code=202)


@router.post("/auth/reset")
def reset(body: ResetApply, session: DB):
    row = session.scalar(select(PasswordReset).where(PasswordReset.token_hash == digest(body.token)))
    if row is None or row.used_at is not None or row.expires_at <= now():
        raise HTTPException(409, "reset_link_invalid")
    user = session.get(User, row.user_id)
    if user is None:
        raise HTTPException(409, "reset_link_invalid")
    user.password_hash = passwords.hash(body.password)
    row.used_at = now()
    session.commit()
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


@router.post("/auth/verify", status_code=202)
def verify_email(body: VerifyEmail, session: DB):
    # Verification links reuse the reset-token table shape: a one-time token for the user.
    row = session.scalar(select(PasswordReset).where(PasswordReset.token_hash == digest(body.token)))
    if row is None or row.used_at is not None or row.expires_at <= now():
        raise HTTPException(409, "verify_link_invalid")
    user = session.get(User, row.user_id)
    if user is not None:
        user.email_verified = True
    row.used_at = now()
    session.commit()
    return Response(status_code=202)


@router.get("/settings/profile")
def profile(user: Owner, session: DB):
    row = session.get(User, user)
    return {
        "name": row.name,
        "email": row.email,
        "is_admin": row.is_admin,
        "onboarding": row.onboarding,
        "email_verified": row.email_verified,
    }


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
    while purge(session, User.id == current.user_id):
        session.flush()
    session.execute(delete(Login).where(Login.user_id == current.user_id))
    session.delete(session.get(User, current.user_id))
    session.commit()
    return Response(status_code=204)
