"""Owner-scoped connections to fixed cloud hosts or operator-configured Ollama."""

import os
import re
from datetime import timedelta
from typing import Annotated, Literal
from uuid import UUID

import httpx
from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, SecretStr
from sqlalchemy import BigInteger, delete, func, select, update
from starlette.concurrency import run_in_threadpool

from .auth import DB, Owner
from .config import BUILTIN_AI, DESKTOP_OLLAMA, model_context, settings
from .llm import ProviderError, endpoint
from .models import ChatTurn, ModelKey, now
from .models_v2 import ChatConsent, RemoteASRConsent
from .privacy import lock_user
from .remote_asr import GROQ_BASE, GROQ_MODEL, GROQ_URL, json_response

router = APIRouter(prefix="/model-key")
SUPPORTED = ("openai/gpt-oss-20b", "openai/gpt-oss-120b", "llama-3.1-8b-instant")
Provider = Literal["groq", "openai", "gemini", "openrouter", "ollama", "builtin"]
BASES = {
    "groq": GROQ_BASE,
    "openai": "https://api.openai.com/v1",
    "gemini": "https://generativelanguage.googleapis.com/v1beta/openai",
    "openrouter": "https://openrouter.ai/api/v1",
}
KEY_PATTERNS = {
    "groq": r"gsk_[A-Za-z0-9_-]{20,200}",
    "openai": r"sk-(?!or-)[A-Za-z0-9_-]{20,400}",
    "gemini": r"AIza[A-Za-z0-9_-]{25,100}",
    "openrouter": r"sk-or-[A-Za-z0-9_-]{20,200}",
}


def base(provider):
    if provider == "builtin":
        if not settings().desktop_dir:
            raise HTTPException(404, "model_unavailable")
        return BUILTIN_AI
    if provider == "ollama":
        url = (settings().ollama_url or "").rstrip("/")
        if not url.endswith("/v1"):
            raise HTTPException(503, "ollama_unavailable")
        return url
    return BASES[provider]


def vault():
    secret = settings().model_vault_key
    if not secret or not re.fullmatch("[a-fA-F0-9]{64}", secret.get_secret_value()):
        raise HTTPException(503, "model_vault_unavailable")
    return AESGCM(bytes.fromhex(secret.get_secret_value()))


def binding(user, provider):
    # Preserve the associated data of pre-0022 Groq keys.
    return user.bytes if provider == "groq" else user.bytes + provider.encode()


def decrypt(row):
    if row.provider in ("ollama", "builtin"):
        return None
    try:
        raw = vault().decrypt(row.encrypted[:12], row.encrypted[12:], binding(row.user_id, row.provider))
    except (InvalidTag, ValueError):
        raise HTTPException(503, "model_vault_unavailable") from None
    return SecretStr(raw.decode("ascii"))


def connections(session, user):
    return list(session.scalars(select(ModelKey).where(ModelKey.user_id == user).order_by(ModelKey.provider)))


def personal_settings(session, user):
    cfg = settings()
    values = {}
    for row in connections(session, user):
        if not row.active and row.provider != "groq":
            continue
        key = decrypt(row)
        if row.provider == "groq":
            values.update(remote_asr_url=GROQ_URL, groq_asr_key=key, speech_model=row.speech_models[0])
        if row.active:
            if cfg.remote_asr_url == GROQ_URL and not cfg.groq_asr_key:
                values.setdefault("groq_asr_key", cfg.llm_key)
            values.update(
                llm_url=base(row.provider),
                llm_key=key,
                llm_model=row.models[0],
                analysis_model=row.analysis,
                chat_models=row.models[1:13],
                llm_mode="external",
                llm_without_key=row.provider in ("ollama", "builtin"),
            )
            if row.provider == "builtin":
                from .local_ai import directory as ai_directory

                values.update(builtin_ai_dir=ai_directory(cfg, user), llm_timeout_seconds=120)
    if cfg.desktop_dir and cfg.whisper_dir:
        from .local_models import directory, preference, speaker_options

        values.update(preference(cfg, user))
        values.update(speaker_options(directory(cfg, user)))
    return cfg.model_copy(update=values) if values else None


async def model_owner(user: Owner, session: DB):
    config = await run_in_threadpool(personal_settings, session, user)
    token = model_context.set(config)
    try:
        yield user
    finally:
        model_context.reset(token)


ModelOwner = Annotated[UUID, Depends(model_owner)]


class Credential(BaseModel):
    provider: Provider = "groq"
    key: SecretStr = SecretStr("")


def verify(key, provider):
    if provider == "ollama" and settings().desktop_dir and base(provider) == DESKTOP_OLLAMA:
        from .desktop_ollama import installed

        try:
            models = sorted(installed())
        except (httpx.HTTPError, ValueError):
            raise HTTPException(503, "local_ollama_offline") from None
        if not models:
            raise HTTPException(422, "local_ollama_empty")
        return models[:500], []
    try:
        url, headers, extensions = endpoint(base(provider), "models")
        if provider != "ollama":
            headers["Authorization"] = "Bearer " + key
        with httpx.Client(timeout=8, trust_env=False, follow_redirects=False) as client:
            if provider == "openrouter":
                # The OpenRouter catalogue is public, verify the key separately.
                with client.stream(
                    "GET", url.copy_with(path="/api/v1/key"), headers=headers, extensions=extensions
                ) as check:
                    if check.status_code in (401, 403):
                        raise HTTPException(422, "invalid_model_key")
                    check.raise_for_status()
            with client.stream("GET", url, headers=headers, extensions=extensions) as response:
                if response.status_code in (401, 403):
                    raise HTTPException(422, "invalid_model_key")
                available = {item["id"] for item in json_response(response)["data"]}
    except (ProviderError, httpx.HTTPError, ValueError, TypeError, KeyError):
        raise HTTPException(503, "model_check_failed") from None
    available = {
        name for name in available if isinstance(name, str) and re.fullmatch(r"[\w./:-]{1,256}", name)
    }
    if provider == "groq":
        models = [name for name in SUPPORTED if name in available]
        audio = [m for m in (GROQ_MODEL, "whisper-large-v3") if m in available]
    else:
        audio = []
        models = sorted(
            name
            for name in available
            if (
                provider in ("ollama", "openrouter")
                or provider == "openai"
                and name.startswith(("gpt-4o", "gpt-4.1"))
                or provider == "gemini"
                and name.startswith("gemini-")
            )
            and not re.search("audio|image|embedding|realtime|tts|transcribe|live-|robotics", name)
        )
    if not models or (provider == "groq" and not audio):
        raise HTTPException(422, "models_unavailable")
    return models[:500], audio


@router.get("")
def status(user: Owner, session: DB):
    from .local_ai import BUILD

    rows = connections(session, user)
    row = next((r for r in rows if r.active), None)
    speech = next((r.speech_models for r in rows if r.provider == "groq"), [])
    try:
        vault()
        enabled = True
    except HTTPException:
        enabled = False
    return {
        "enabled": enabled,
        "desktop": bool(settings().desktop_dir and settings().whisper_dir),
        "connected": bool(row),
        "provider": row.provider if row else None,
        "ollama": bool(settings().ollama_url),
        "builtin": bool(settings().desktop_dir and BUILD),
        "connections": [
            dict(provider=r.provider, models=r.models, analysis=r.analysis or r.models[0]) for r in rows
        ],
        "models": row.models if row else [],
        "speech": speech[0] if speech else None,
        "speech_models": speech,
    }


@router.get("/usage")
def usage(user: Owner, session: DB):
    model = ChatTurn.context["model"].astext

    def total(key):
        return func.coalesce(func.sum(ChatTurn.usage[key].astext.cast(BigInteger)), 0)

    rows = session.execute(
        select(model, func.count(), total("prompt_tokens"), total("completion_tokens"))
        .where(
            ChatTurn.user_id == user,
            ChatTurn.mode == "llm",
            ChatTurn.created_at >= now() - timedelta(days=30),
        )
        .group_by(model)
        .order_by(model)
    )
    return [dict(model=m, requests=n, input=i, output=o) for m, n, i, o in rows]


def reset_grants(session, user):
    for model in (ChatConsent, RemoteASRConsent):
        session.execute(delete(model).where(model.user_id == user))


@router.put("")
def connect(body: Credential, user: Owner, session: DB):
    provider = body.provider
    value = body.key.get_secret_value().strip()
    if provider in ("ollama", "builtin"):
        if value:
            raise HTTPException(422, "invalid_model_key")
        encrypted = b""
    elif not re.fullmatch(KEY_PATTERNS[provider], value):
        raise HTTPException(422, "invalid_model_key")
    else:
        nonce = os.urandom(12)
        encrypted = nonce + vault().encrypt(nonce, value.encode("ascii"), binding(user, provider))
    session.rollback()
    if provider == "builtin":
        from . import local_ai

        if not settings().desktop_dir or not local_ai.installed(local_ai.directory(settings(), user)):
            raise HTTPException(409, "model_unavailable")
        models, audio = [local_ai.MODEL], []
    else:
        models, audio = verify(value, provider)
    if not lock_user(session, user):
        raise HTTPException(401, "authentication_required")
    session.execute(update(ModelKey).where(ModelKey.user_id == user).values(active=False))
    session.merge(
        ModelKey(
            user_id=user,
            provider=provider,
            active=True,
            encrypted=encrypted,
            models=models,
            analysis=None,
            speech_models=audio,
        )
    )
    reset_grants(session, user)
    session.commit()
    return status(user, session)


class Selection(BaseModel):
    provider: Provider
    chat: str
    analysis: str
    speech: str | None = None


@router.post("/refresh")
def refresh(provider: Provider, user: Owner, session: DB):
    if provider == "builtin":
        return status(user, session)
    row = session.get(ModelKey, (user, provider))
    if not row:
        raise HTTPException(404, "not_connected")
    key = decrypt(row)
    original = row.encrypted
    session.rollback()
    models, audio = verify(key.get_secret_value() if key else "", provider)
    lock_user(session, user)
    row = session.get(ModelKey, (user, provider), populate_existing=True)
    if not row or row.encrypted != original:
        raise HTTPException(409, "model_unavailable")

    def preserve(old, new):
        return [old[0], *[m for m in new if m != old[0]]] if old and old[0] in new else new

    models = preserve(row.models, models)
    audio = preserve(row.speech_models, audio)
    if row.active and (models[:13] != row.models[:13] or (row.analysis and row.analysis not in models)):
        session.execute(delete(ChatConsent).where(ChatConsent.user_id == user))
    if audio[:1] != row.speech_models[:1]:
        session.execute(delete(RemoteASRConsent).where(RemoteASRConsent.user_id == user))
    row.models = models
    row.speech_models = audio
    if row.analysis not in models:
        row.analysis = None
    session.commit()
    return status(user, session)


@router.patch("")
def select_models(body: Selection, user: Owner, session: DB):
    lock_user(session, user)
    rows = connections(session, user)
    row = next((r for r in rows if r.provider == body.provider), None)
    if not row or body.chat not in row.models or body.analysis not in row.models:
        raise HTTPException(409, "model_unavailable")
    base(row.provider)
    decrypt(row)
    if body.speech:
        groq = next((r for r in rows if r.provider == "groq"), None)
        if not groq or body.speech not in groq.speech_models:
            raise HTTPException(409, "model_unavailable")
        if groq.speech_models[0] != body.speech:
            groq.speech_models = [body.speech, *[m for m in groq.speech_models if m != body.speech]]
            session.execute(delete(RemoteASRConsent).where(RemoteASRConsent.user_id == user))
    if not row.active or row.models[0] != body.chat or (row.analysis or row.models[0]) != body.analysis:
        for item in rows:
            item.active = item is row
        row.models = [body.chat, *[m for m in row.models if m != body.chat]]
        row.analysis = body.analysis
        session.execute(delete(ChatConsent).where(ChatConsent.user_id == user))
    session.commit()
    return status(user, session)


@router.delete("")
def disconnect(user: Owner, session: DB, provider: Provider = "groq"):
    lock_user(session, user)
    if session.execute(
        delete(ModelKey).where(ModelKey.user_id == user, ModelKey.provider == provider)
    ).rowcount:
        reset_grants(session, user)
    session.commit()
    return status(user, session)
