import hashlib
import secrets
from datetime import timedelta
from typing import Annotated
from uuid import UUID

from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from fastapi import Depends, HTTPException, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.orm import Session

from .config import settings
from .db import db
from .models import Login, User, now

DB = Annotated[Session, Depends(db)]
Bearer = Annotated[HTTPAuthorizationCredentials | None, Depends(HTTPBearer(auto_error=False))]
passwords = PasswordHasher(time_cost=3, memory_cost=65536, parallelism=2)
dummy = passwords.hash(secrets.token_hex(32))


def digest(token: str):
    return hashlib.sha256(token.encode()).hexdigest()


def issue(session: Session, user_id: UUID) -> str:
    token = secrets.token_urlsafe(32)
    session.add(
        Login(
            token_hash=digest(token),
            user_id=user_id,
            expires_at=now() + timedelta(hours=settings().session_hours),
        )
    )
    return token


def verify(session: Session, email: str, password: str) -> User:
    user = session.scalar(select(User).where(User.email == email.casefold()))
    try:
        passwords.verify(user.password_hash if user else dummy, password)
    except VerifyMismatchError:
        raise HTTPException(401, "invalid_credentials") from None
    if user is None or user.blocked:
        raise HTTPException(401, "invalid_credentials")
    if passwords.check_needs_rehash(user.password_hash):
        user.password_hash = passwords.hash(password)
    return user


def authenticated_session(session: DB, bearer: Bearer) -> Login:
    if bearer and len(bearer.credentials) == 43:
        row = session.get(Login, digest(bearer.credentials))
        if row is not None and row.expires_at > now() and not session.get(User, row.user_id).blocked:
            return row
    raise HTTPException(401, "authentication_required", headers={"WWW-Authenticate": "Bearer"})


def require_unlocked(request: Request, login: Login):
    guard = getattr(request.app.state, "desktop_lock", None)
    if guard and guard.status(login)["locked"]:
        raise HTTPException(423, "desktop_locked")


def login_session(request: Request, current: Annotated[Login, Depends(authenticated_session)]) -> Login:
    require_unlocked(request, current)
    return current


LoginSession = Annotated[Login, Depends(login_session)]


def owner(login: LoginSession) -> UUID:
    return login.user_id


Owner = Annotated[UUID, Depends(owner)]
