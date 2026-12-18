import asyncio
import ipaddress
import json
import socket
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Literal

import httpx
from pydantic import BaseModel, Field, ValidationError

from .config import BUILTIN_AI, valid_provider_base
from .config import model_settings as settings


class ProviderError(Exception):
    pass


TAILNET = ipaddress.ip_network("100.64.0.0/10")


def endpoint(base: str, route: str) -> tuple[httpx.URL, dict, dict]:
    """Resolve once and connect to exactly that address, preserving HTTPS host verification.

    Plain HTTP is additionally allowed for Tailnet addresses (100.64.0.0/10),
    mirroring the remote-ASR policy: a trusted private network, pinned to the
    resolved IP.
    """
    try:
        url = httpx.URL(base)
        if not valid_provider_base(url):
            raise ProviderError("invalid_provider_endpoint")
        host = url.host
        port = url.port or 443
        addresses = {
            ipaddress.ip_address(row[4][0]) for row in socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
        }
        private_ips = settings().private_provider_ips
        if not addresses or any(
            (not addr.is_global and addr not in TAILNET and addr not in private_ips)
            or addr.is_multicast
            or addr.is_reserved
            or getattr(addr, "ipv4_mapped", None) is not None
            or getattr(addr, "sixtofour", None) is not None
            or getattr(addr, "teredo", None) is not None
            or addr in ipaddress.ip_network("64:ff9b::/96")
            for addr in addresses
        ):
            raise ProviderError("nonpublic_provider_address")
        if url.scheme == "http" and not all(addr in TAILNET or addr in private_ips for addr in addresses):
            raise ProviderError("http_provider_requires_tailnet")
        ip = str(sorted(addresses, key=lambda addr: (addr.version, int(addr)))[0])
        authority = f"[{host}]" if ":" in host else host
        return (
            url.copy_with(host=ip, path=f"{url.path.rstrip('/')}/{route}"),
            {"Host": authority if port == 443 else f"{authority}:{port}"},
            {"sni_hostname": host},
        )
    except (ValueError, httpx.InvalidURL, OSError):
        raise ProviderError("invalid_provider_endpoint") from None


def authorization(*, for_llm: bool = False) -> dict:
    cfg = settings()
    if for_llm and cfg.llm_without_key:
        return {}
    try:
        key = (
            cfg.llm_key.get_secret_value()
            if for_llm and cfg.llm_key
            else Path(cfg.compatible_key_file).read_text().strip()
            if cfg.compatible_key_file
            else cfg.compatible_key.get_secret_value()
            if cfg.compatible_key
            else ""
        )
    except (OSError, ValueError):
        raise ProviderError("provider_key_unavailable") from None
    if key and (len(key) > 4096 or not key.isascii() or any(ch.isspace() for ch in key)):
        raise ProviderError("invalid_provider_key")
    return {"Authorization": f"Bearer {key}"} if key else {}


class Usage(BaseModel):
    prompt_tokens: int = Field(0, ge=0, le=10_000_000)
    completion_tokens: int = Field(0, ge=0, le=10_000_000)
    total_tokens: int = Field(0, ge=0, le=20_000_000)


class ProviderEvent(BaseModel):
    kind: Literal["delta", "usage"]
    text: str = ""
    usage: Usage | None = None


def decode_chunk(line: str) -> list[ProviderEvent]:
    if not line.startswith("data:"):
        return []
    value = line[5:].strip()
    if value == "[DONE]":
        return []
    try:
        data = json.loads(value)
        if data.get("error"):
            raise ValueError
        result = []
        for choice in data.get("choices", []):
            delta = choice.get("delta") or {}
            if delta.get("tool_calls") or delta.get("function_call"):
                raise ValueError
            if delta.get("content"):
                result.append(ProviderEvent(kind="delta", text=delta["content"]))
        if data.get("usage") is not None:
            result.append(ProviderEvent(kind="usage", usage=Usage.model_validate(data["usage"])))
        return result
    except (ValueError, TypeError, AttributeError, ValidationError):
        raise ProviderError("malformed_provider_stream") from None


async def bounded_lines(resp: httpx.Response) -> AsyncIterator[str]:
    total = 0
    pending = b""
    try:
        async for chunk in resp.aiter_raw():
            total += len(chunk)
            if total > 256_000:
                raise ProviderError("provider_output_too_large")
            *lines, pending = (pending + chunk).split(b"\n")
            for line in lines:
                yield line.decode("utf-8").rstrip("\r")
        if pending:
            yield pending.decode("utf-8")
    except UnicodeError:
        raise ProviderError("malformed_provider_stream") from None


async def completions(
    system: str, payload: dict, *, output_budget: int | None = None, model: str | None = None
) -> AsyncIterator[ProviderEvent]:
    from .free import token_counts

    counts = token_counts.get()
    initial = dict(counts or {})
    cfg = settings()
    if cfg.llm_mode == "off":
        raise ProviderError("llm_disabled")
    if model is not None and model not in cfg.available_chat_models:
        raise ProviderError("model_unavailable")
    base = cfg.llm_url or cfg.compatible_url
    body = {
        "model": model or cfg.analysis_model or cfg.llm_model,
        "stream": True,
        "stream_options": {"include_usage": True},
        "temperature": 0,
        "max_tokens": output_budget if output_budget is not None else cfg.llm_max_output_tokens,
        "response_format": {"type": "json_object"},
        "messages": [
            {"role": "system", "content": system},
            {"role": "user", "content": json.dumps(payload, ensure_ascii=False)},
        ],
    }
    started = False
    last_usage = None
    if cfg.local_ai and base == BUILTIN_AI:
        from .local_ai import complete

        try:
            async with asyncio.timeout(cfg.llm_timeout_seconds):
                text = await complete(
                    cfg.builtin_ai_dir, system, body["messages"][1]["content"], body["max_tokens"]
                )
        except (ValueError, OSError, TimeoutError):
            raise ProviderError("model_unavailable") from None
        yield ProviderEvent(kind="delta", text=text)
        return
    try:
        async with asyncio.timeout(cfg.llm_timeout_seconds):
            for attempt in range(cfg.llm_retries + 1):
                if cfg.local_ai:
                    from .desktop_ollama import ROOT, check_local

                    try:
                        await asyncio.to_thread(check_local, body["model"])
                    except (ValueError, httpx.HTTPError):
                        raise ProviderError("model_unavailable") from None
                    url, headers, extensions = httpx.URL(ROOT + "/v1/chat/completions"), {}, {}
                else:
                    url, headers, extensions = await asyncio.to_thread(endpoint, base, "chat/completions")
                headers.update(authorization(for_llm=True))
                headers["Accept-Encoding"] = "identity"
                async with httpx.AsyncClient(
                    timeout=httpx.Timeout(cfg.llm_timeout_seconds, connect=5),
                    trust_env=False,
                    follow_redirects=False,
                ) as client:
                    try:
                        async with client.stream(
                            "POST", url, headers=headers, extensions=extensions, json=body
                        ) as resp:
                            if resp.status_code in (429, 502, 503, 504) and attempt < cfg.llm_retries:
                                pass
                            elif resp.status_code != 200:
                                raise ProviderError("provider_http_error")
                            else:
                                if (
                                    not resp.headers.get("content-type", "").startswith("text/event-stream")
                                    or resp.headers.get("content-encoding", "identity") != "identity"
                                ):
                                    raise ProviderError("malformed_provider_stream")
                                async for line in bounded_lines(resp):
                                    if line.startswith("data:") and line[5:].strip() == "[DONE]":
                                        return
                                    for event in decode_chunk(line):
                                        started = True
                                        if event.usage:
                                            # Groq can repeat the same totals in the final usage-only chunk.
                                            if event.usage == last_usage:
                                                continue
                                            last_usage = event.usage
                                            if counts is not None:
                                                counts.update(
                                                    prompt_tokens=initial.get("prompt_tokens", 0)
                                                    + event.usage.prompt_tokens,
                                                    completion_tokens=initial.get("completion_tokens", 0)
                                                    + event.usage.completion_tokens,
                                                )
                                        yield event
                                if not started:
                                    raise ProviderError("empty_provider_stream")
                                return
                    except (httpx.ConnectError, httpx.ConnectTimeout):
                        if started or attempt >= cfg.llm_retries:
                            raise
                await asyncio.sleep(0.25 * (2**attempt))
    except (TimeoutError, httpx.HTTPError):
        raise ProviderError("provider_unavailable") from None
