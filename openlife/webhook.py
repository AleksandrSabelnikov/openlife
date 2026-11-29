"""Best-effort webhook delivery with HMAC signatures. Never blocks the worker's outcome."""

import hashlib
import hmac
import ipaddress
import json
import socket
from uuid import uuid4

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from .config import settings
from .db import engine
from .llm import TAILNET
from .models import Webhook, now
from .technical import log


def validate(url: str) -> httpx.URL:
    parsed = httpx.URL(url)
    if parsed.scheme not in ("http", "https") or parsed.userinfo or parsed.fragment or not parsed.host:
        raise ValueError("invalid_webhook_url")
    return parsed


def _pinned_target(url: httpx.URL) -> tuple[httpx.URL, dict]:
    """Resolve once and connect to exactly that address (same policy as LLM endpoints)."""
    port = url.port or (443 if url.scheme == "https" else 80)
    addresses = {
        ipaddress.ip_address(row[4][0]) for row in socket.getaddrinfo(url.host, port, type=socket.SOCK_STREAM)
    }
    if not addresses or any(
        (not addr.is_global and addr not in TAILNET) or addr.is_multicast or addr.is_reserved
        for addr in addresses
    ):
        raise ValueError("nonpublic_webhook_address")
    ip = str(sorted(addresses, key=lambda addr: (addr.version, int(addr)))[0])
    authority = f"[{url.host}]" if ":" in url.host else url.host
    host_header = authority if port in (80, 443) else f"{authority}:{port}"
    return url.copy_with(host=ip), {"Host": host_header}


def deliver(user_id, event_type: str, payload: dict) -> int:
    """Deliver to all active subscriptions matching the event type. Returns delivery count."""
    cfg = settings()
    try:
        with Session(engine()) as session:
            hooks = session.scalars(
                select(Webhook).where(Webhook.user_id == user_id, Webhook.active.is_(True))
            ).all()
            targets = [
                (hook.url, hook.secret) for hook in hooks if hook.active and event_type in hook.events.split()
            ]
        body = json.dumps(
            {
                "schema_version": 1,
                "event_id": str(uuid4()),
                "type": event_type,
                "occurred_at": now().isoformat(),
                "payload": payload,
            },
            ensure_ascii=False,
        ).encode()
        delivered = 0
        for raw_url, secret in targets:
            try:
                target, headers = _pinned_target(validate(raw_url))
                headers["Content-Type"] = "application/json"
                headers["X-OpenLife-Event"] = event_type
                headers["X-OpenLife-Signature"] = hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()
                with httpx.Client(
                    timeout=cfg.webhook_timeout_seconds, trust_env=False, follow_redirects=False
                ) as client:
                    response = client.post(target, content=body, headers=headers)
                if response.status_code < 300:
                    delivered += 1
                else:
                    log("webhook_status", status=response.status_code)
            except Exception:  # noqa: BLE001 - delivery is best-effort by design
                log("webhook_failed")
        return delivered
    except Exception:  # noqa: BLE001 - a subscription outage must not lose the recording outcome
        log("webhook_unavailable")
        return 0
