import json
import secrets
from datetime import UTC, date, datetime, time, timedelta
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.encoders import jsonable_encoder
from fastapi.responses import JSONResponse
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, ValidationError
from sqlalchemy import select

from .auth import DB, Owner, digest
from .memory_v2 import conversation, hybrid, insights, tasks_v2, timeline_v2
from .models import now
from .models_v2 import AccessGrant
from .privacy import can_process, lock_user

router = APIRouter()
Scope = Literal["memory:read", "conversation:read", "timeline:read", "tasks:read", "summary:read"]
VERSIONS = ("2025-03-26", "2025-06-18", "2025-11-25")


class Mint(BaseModel):
    scopes: set[Scope] = Field(min_length=1, max_length=5)
    hours: int = Field(24, ge=1, le=168)


class MintResult(BaseModel):
    id: UUID
    access_token: str
    scopes: list[Scope]
    expires_at: datetime


class Window(BaseModel):
    model_config = ConfigDict(extra="forbid")
    since: AwareDatetime | None = None
    until: AwareDatetime | None = None
    limit: int = Field(15, ge=1, le=30)


class Search(Window):
    query: str = Field(min_length=1, max_length=500, pattern=r"\S")


class Conversation(BaseModel):
    model_config = ConfigDict(extra="forbid")
    recording_id: UUID


class Daily(BaseModel):
    model_config = ConfigDict(extra="forbid")
    day: date


TOOLS = {
    "search_memory": ("memory:read", Search, "Search the authorized user's memory."),
    "get_conversation": (
        "conversation:read",
        Conversation,
        "Read a conversation and its source annotations.",
    ),
    "get_timeline": ("timeline:read", Window, "List reported conversation events."),
    "get_tasks": ("tasks:read", Window, "List task proposals and statuses."),
    "get_daily_summary": ("summary:read", Daily, "Get an extractive daily summary in UTC."),
}


@router.post("/api/v2/mcp/tokens", status_code=201)
def mint(body: Mint, user: Owner, session: DB) -> MintResult:
    lock_user(session, user)
    if not can_process(session, user):
        raise HTTPException(403, "processing_consent_required")
    token = f"olm_{secrets.token_urlsafe(32)}"
    scopes = sorted(body.scopes)
    row = AccessGrant(
        user_id=user,
        digest=digest(token),
        scopes=" ".join(scopes),
        expires_at=now() + timedelta(hours=body.hours),
    )
    session.add(row)
    session.flush()
    result = MintResult(id=row.id, access_token=token, scopes=scopes, expires_at=row.expires_at)
    session.commit()
    return result


@router.get("/api/v2/mcp/tokens")
def list_grants(user: Owner, session: DB):
    return [
        {"id": row.id, "scopes": row.scopes.split(), "expires_at": row.expires_at}
        for row in session.scalars(
            select(AccessGrant)
            .where(
                AccessGrant.user_id == user, AccessGrant.revoked.is_(False), AccessGrant.expires_at > now()
            )
            .order_by(AccessGrant.expires_at)
            .limit(100)
        )
    ]


@router.delete("/api/v2/mcp/tokens/{grant_id}", status_code=204)
def revoke(grant_id: UUID, user: Owner, session: DB):
    row = session.scalar(
        select(AccessGrant).where(AccessGrant.user_id == user, AccessGrant.id == grant_id).with_for_update()
    )
    if not row:
        raise HTTPException(404, "not_found")
    row.revoked = True
    session.commit()
    return Response(status_code=204)


def grant(request, session):
    scheme, _, token = request.headers.get("authorization", "").partition(" ")
    if scheme.casefold() == "bearer" and len(token) == 47 and token.startswith("olm_"):
        row = session.scalar(
            select(AccessGrant).where(AccessGrant.digest == digest(token)).with_for_update(read=True)
        )
        if row and not row.revoked and row.expires_at > now() and can_process(session, row.user_id):
            return row
    raise HTTPException(401, "mcp_authorization_required", headers={"WWW-Authenticate": "Bearer"})


def rpc(request_id, *, result=None, error=None, status=200):
    payload = {"jsonrpc": "2.0", "id": request_id}
    if error:
        payload["error"] = {"code": error[0], "message": error[1]}
    else:
        payload["result"] = result
    return JSONResponse(jsonable_encoder(payload), status_code=status)


def dispatch(name, args, session, user):
    if isinstance(args, Window) and args.since and args.until and args.since >= args.until:
        raise ValueError("invalid time range")
    if name == "search_memory":
        # The MCP grant is read-only and does not authorize sending a client's query off-host.
        from .config import settings

        return hybrid(
            session,
            user,
            args.query,
            since=args.since,
            until=args.until,
            limit=args.limit,
            dense=settings().embedding_provider == "local",
        )
    if name == "get_conversation":
        result = conversation(session, user, args.recording_id, max_segments=100)
        if result is None:
            raise LookupError
        return result
    if name == "get_timeline":
        return timeline_v2(session, user, args.since, args.until, args.limit)
    if name == "get_tasks":
        return tasks_v2(session, user, args.since, args.until, args.limit)
    start = datetime.combine(args.day, time.min, UTC)
    stop = start + timedelta(days=1)
    return {
        "day": args.day,
        "observations": insights(session, user, since=start, until=stop, family="episodic", limit=15),
    }


@router.post("/mcp")
async def mcp(request: Request, session: DB):
    if "origin" in request.headers:  # only server-to-server clients, no browser or cross-origin DNS rebinding
        raise HTTPException(403, "mcp_browser_origin_denied")
    protocol = request.headers.get("mcp-protocol-version")
    if protocol and protocol not in VERSIONS:
        raise HTTPException(400, "unsupported_mcp_version")
    if request.headers.get("content-type", "").partition(";")[0] != "application/json":
        raise HTTPException(415, "expected_json")
    chunks = bytearray()
    async for chunk in request.stream():
        chunks.extend(chunk)
        if len(chunks) > 32_768:
            raise HTTPException(413, "mcp_request_too_large")
    from fastapi.concurrency import run_in_threadpool

    return await run_in_threadpool(handle, request, session, chunks)


def handle(request, session, chunks):
    actor = grant(request, session)
    scopes = set(actor.scopes.split())
    try:
        data = json.loads(chunks)
    except (ValueError, RecursionError):
        return rpc(None, error=(-32700, "Parse error"), status=400)
    if not isinstance(data, dict) or data.get("jsonrpc") != "2.0" or not isinstance(data.get("method"), str):
        return rpc(None, error=(-32600, "Invalid request"), status=400)
    method = data["method"]
    if "id" not in data:
        return Response(status_code=202)
    req_id = data["id"]
    if type(req_id) not in (int, str):
        return rpc(None, error=(-32600, "Invalid request"), status=400)
    params = data.get("params", {})
    if not isinstance(params, dict):
        return rpc(req_id, error=(-32602, "Invalid params"))
    if method == "initialize":
        version = params.get("protocolVersion")
        return rpc(
            req_id,
            result={
                "protocolVersion": version if version in VERSIONS else VERSIONS[-1],
                "capabilities": {"tools": {}},
                "serverInfo": {"name": "OpenLife", "version": "0.2.0"},
            },
        )
    if method == "ping":
        return rpc(req_id, result={})
    if method == "tools/list":
        return rpc(
            req_id,
            result={
                "tools": [
                    {
                        "name": name,
                        "inputSchema": model.model_json_schema(),
                        "description": description,
                        "annotations": {
                            "readOnlyHint": True,
                            "destructiveHint": False,
                            "openWorldHint": False,
                        },
                    }
                    for name, (scope, model, description) in TOOLS.items()
                    if scope in scopes
                ]
            },
        )
    if method != "tools/call":
        return rpc(req_id, error=(-32601, "Method not found"))
    name = params.get("name")
    if not isinstance(name, str) or name not in TOOLS or TOOLS[name][0] not in scopes:
        return rpc(req_id, error=(-32602, "Unknown or unauthorized tool"))
    try:
        args = TOOLS[name][1].model_validate(params.get("arguments", {}))
        result = jsonable_encoder(dispatch(name, args, session, actor.user_id))
    except (ValueError, LookupError, OverflowError, ValidationError):
        return rpc(
            req_id,
            result={"isError": True, "content": [{"type": "text", "text": "Invalid input or not found."}]},
        )
    structured = {"data": result, "untrusted_content": True}
    return rpc(
        req_id,
        result={
            "structuredContent": structured,
            "content": [{"type": "text", "text": json.dumps(structured, ensure_ascii=False)}],
        },
    )
