"""Account-scoped Groq credentials. No caller-supplied endpoint or key readback."""

import os
import re
from typing import Annotated
from uuid import UUID

import httpx
from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, SecretStr
from sqlalchemy import delete
from starlette.concurrency import run_in_threadpool

from .auth import DB, Owner
from .config import model_context, settings
from .llm import ProviderError, endpoint
from .models import ModelKey
from .models_v2 import ChatConsent, RemoteASRConsent
from .privacy import lock_user
from .remote_asr import GROQ_BASE, GROQ_MODEL, GROQ_URL, json_response

router = APIRouter(prefix="/model-key")
SUPPORTED = ("openai/gpt-oss-20b", "openai/gpt-oss-120b", "llama-3.1-8b-instant")


def vault():
    secret = settings().model_vault_key
    if not secret or not re.fullmatch("[a-fA-F0-9]{64}", secret.get_secret_value()):
        raise HTTPException(503, "model_vault_unavailable")
    return AESGCM(bytes.fromhex(secret.get_secret_value()))


def personal_settings(session, user):
    row = session.get(ModelKey, user)
    if not row:
        return None
    try:
        raw = vault().decrypt(row.encrypted[:12], row.encrypted[12:], user.bytes)
    except (InvalidTag, ValueError):
        raise HTTPException(503, "model_vault_unavailable") from None
    key = SecretStr(raw.decode("ascii"))
    return settings().model_copy(
        update={
            "llm_url": GROQ_BASE,
            "llm_key": key,
            "llm_model": row.models[0],
            "chat_models": row.models[1:],
            "llm_mode": "external",
            "remote_asr_url": GROQ_URL,
            "groq_asr_key": key,
        }
    )


async def model_owner(user: Owner, session: DB):
    config = await run_in_threadpool(personal_settings, session, user)
    token = model_context.set(config)
    try:
        yield user
    finally:
        model_context.reset(token)


ModelOwner = Annotated[UUID, Depends(model_owner)]


class Credential(BaseModel):
    key: SecretStr


def verify(key):
    try:
        url, headers, extensions = endpoint(GROQ_BASE, "models")
        headers["Authorization"] = "Bearer " + key
        with httpx.Client(timeout=8, trust_env=False, follow_redirects=False) as client:
            with client.stream("GET", url, headers=headers, extensions=extensions) as response:
                if response.status_code in (401, 403):
                    raise HTTPException(422, "invalid_model_key")
                available = {item["id"] for item in json_response(response)["data"]}
    except (ProviderError, httpx.HTTPError, ValueError, TypeError, KeyError):
        raise HTTPException(503, "model_check_failed") from None
    models = [name for name in SUPPORTED if name in available]
    if not models or GROQ_MODEL not in available:
        raise HTTPException(422, "models_unavailable")
    return models


@router.get("")
def status(user: Owner, session: DB):
    row = session.get(ModelKey, user)
    try:
        vault()
        if row:
            personal_settings(session, user)
        enabled = True
    except HTTPException:
        enabled = False
    return {
        "enabled": enabled,
        "connected": bool(row),
        "models": row.models if row else [],
        "speech": GROQ_MODEL,
    }


def reset_grants(session, user):
    for model in (ChatConsent, RemoteASRConsent):
        session.execute(delete(model).where(model.user_id == user))


@router.put("")
def connect(body: Credential, user: Owner, session: DB):
    cipher = vault()
    value = body.key.get_secret_value().strip()
    if not re.fullmatch(r"gsk_[A-Za-z0-9_-]{20,200}", value):
        raise HTTPException(422, "invalid_model_key")
    session.rollback()
    models = verify(value)
    nonce = os.urandom(12)
    encrypted = nonce + cipher.encrypt(nonce, value.encode("ascii"), user.bytes)
    if not lock_user(session, user):
        raise HTTPException(401, "authentication_required")
    session.merge(ModelKey(user_id=user, encrypted=encrypted, models=models))
    reset_grants(session, user)
    session.commit()
    return status(user, session)


@router.delete("")
def disconnect(user: Owner, session: DB):
    lock_user(session, user)
    if session.execute(delete(ModelKey).where(ModelKey.user_id == user)).rowcount:
        reset_grants(session, user)
    session.commit()
    return status(user, session)
