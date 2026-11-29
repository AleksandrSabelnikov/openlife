"""OpenLife agent runtime: an LLM loop over a fixed set of owner-scoped tools.

Design follows the hermes-agent patterns (reference, MIT): a small registry of
allowed tools, bounded results, a durable event stream (``agent.*`` envelopes),
and an approval gate for the only mutating tool (``propose_task`` creates a
*suggested* task the user must confirm).
"""

import asyncio
import json
from contextlib import aclosing
from datetime import date, datetime, time, timedelta
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, ValidationError
from sqlalchemy.orm import Session

from .chat import allowed
from .config import settings
from .db import engine
from .llm import ProviderError, completions
from .memory_v2 import conversation, hybrid, insights, tasks_v2
from .models import Task
from .privacy import can_process, lock_user

MAX_STEPS = 5
MAX_RESULT_CHARS = 2000

SYSTEM = """Ты — ассистент OpenLife, работаешь с данными одного пользователя.
Выполняй поручение, вызывая инструменты. Доступные инструменты и их аргументы:
- search_conversations {query}: найти разговоры по тексту
- search_memory {query}: найти наблюдения в памяти
- get_conversation {recording_id}: карточка разговора (участники, наблюдения)
- get_tasks {limit}: список задач
- get_daily_summary {day}: итоги дня (YYYY-MM-DD)
- propose_task {description, deadline?, assignee?}: предложить задачу пользователю (пользователь подтвердит)
Правила: не выдумывай идентификаторы — только из результатов инструментов. propose_task — только при явном поручении создать задачу.
Когда поручение выполнено или данных не хватает, верни ровно JSON: {"done": "краткий итог для пользователя на русском"}.
Пока продолжаешь работу, возвращай ровно JSON: {"tool": "имя", "args": {...}}.
Возвращай только JSON, без пояснений."""


class AgentInstruction(BaseModel):
    instruction: str = Field(min_length=3, max_length=500, pattern=r"\S")


class _ToolCall(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    tool: str = Field(min_length=1, max_length=64)
    args: dict = Field(default_factory=dict)


class _Done(BaseModel):
    model_config = ConfigDict(extra="forbid")
    done: str = Field(min_length=1, max_length=4000)


def _clip(value) -> str:
    text = json.dumps(value, ensure_ascii=False, default=str)
    return text[:MAX_RESULT_CHARS]


def _run_tool(session: Session, user: UUID, name: str, args: dict):
    if name == "search_conversations":
        query = str(args.get("query", ""))[:200]
        hits = hybrid(session, user, query, limit=5, dense=settings().embedding_provider == "local")
        return [
            {
                "recording_id": hit["source"].recording_id,
                "segment_id": hit["source"].segment_id,
                "start": hit["source"].start,
                "summary": hit["summary"],
            }
            for hit in hits
        ]
    if name == "search_memory":
        query = str(args.get("query", ""))[:200]
        return hybrid(session, user, query, limit=5, dense=settings().embedding_provider == "local")
    if name == "get_conversation":
        recording_id = UUID(str(args.get("recording_id", "")))
        result = conversation(session, user, recording_id, max_segments=20)
        if result is None:
            raise LookupError
        result["segments"] = result["segments"][:20]
        return result
    if name == "get_tasks":
        limit = int(args.get("limit", 10))
        return tasks_v2(session, user, limit=min(limit, 25))
    if name == "get_daily_summary":
        day = date.fromisoformat(str(args.get("day", "")))
        start = datetime.combine(day, time.min)
        return {
            "day": day.isoformat(),
            "observations": insights(
                session, user, since=start, until=start + timedelta(days=1), family="episodic", limit=15
            ),
        }
    if name == "propose_task":
        description = str(args.get("description", "")).strip()[:600]
        if not description:
            raise ValueError("description is required")
        deadline = date.fromisoformat(str(args["deadline"])) if args.get("deadline") else None
        assignee = str(args.get("assignee", "")).strip()[:80] or None
        row = Task(
            user_id=user,
            origin="agent",
            description=description,
            status="suggested",
            deadline=deadline,
            assignee=assignee,
        )
        session.add(row)
        session.flush()
        return {
            "task_id": row.id,
            "status": row.status,
            "note": "Задача предложена; пользователь подтвердит её в приложении.",
        }
    raise ValueError(f"unknown tool: {name}")


def _parse(raw: str):
    try:
        parsed = json.loads(raw)
    except ValueError:
        return None
    if isinstance(parsed, dict) and "done" in parsed:
        try:
            return _Done.model_validate(parsed)
        except ValidationError:
            return None
    if isinstance(parsed, dict) and "tool" in parsed:
        try:
            return _ToolCall.model_validate(parsed)
        except ValidationError:
            return None
    return None


def _check_allowed(user: UUID) -> bool:
    with Session(engine()) as session:
        lock_user(session, user)
        return allowed(session, user, for_llm=True)


async def run_agent(user: UUID, instruction: str, emit):
    """Run the loop; emit(event_type, payload). The caller owns the SSE connection."""
    cfg = settings()
    if cfg.llm_mode == "off":
        await emit("agent.failed", {"reason": "llm_disabled"})
        return
    if not _check_allowed(user):
        await emit("agent.failed", {"reason": "consent_required"})
        return
    context: list[dict] = [{"role": "user", "content": instruction}]
    used_tools: list[str] = []
    final = None
    for step in range(MAX_STEPS + 1):
        try:
            payload = {
                "step": step,
                "instruction": instruction,
                "context": context[-6:],
                "tools_used": used_tools,
            }
            parts = []
            async with aclosing(completions(SYSTEM, payload)) as stream:
                async for event in stream:
                    if event.kind == "delta":
                        parts.append(event.text)
            parsed = _parse("".join(parts))
        except ProviderError as exc:
            await emit("agent.failed", {"reason": str(exc)})
            return
        if parsed is None:
            await emit("agent.failed", {"reason": "invalid_agent_json"})
            return
        if isinstance(parsed, _Done):
            final = parsed.done
            break
        if parsed.tool not in (
            "search_conversations",
            "search_memory",
            "get_conversation",
            "get_tasks",
            "get_daily_summary",
            "propose_task",
        ):
            await emit("agent.failed", {"reason": "unknown_tool"})
            return
        await emit("agent.tool.started", {"tool": parsed.tool, "step": step})
        try:

            def invoke():
                with Session(engine()) as session:
                    if not can_process(session, user):
                        raise LookupError
                    result = _run_tool(session, user, parsed.tool, parsed.args)
                    session.commit()
                    return result

            result = await asyncio.to_thread(invoke)
            preview = _clip(result)
            await emit("agent.tool.completed", {"tool": parsed.tool, "step": step, "preview": preview})
        except (LookupError, ValueError, KeyError) as exc:
            await emit("agent.tool.completed", {"tool": parsed.tool, "step": step, "error": str(exc)[:200]})
            context.append(
                {"role": "user", "content": f"Инструмент {parsed.tool} вернул ошибку: {str(exc)[:200]}"}
            )
            continue
        used_tools.append(parsed.tool)
        context.append({"role": "user", "content": f"Результат инструмента {parsed.tool}: {preview}"})
        if step == MAX_STEPS:
            final = "Поручение не завершено за лимит инструментов. Попробуйте разбить его на части."
    await emit("agent.completed", {"summary": final or "Готово."})
