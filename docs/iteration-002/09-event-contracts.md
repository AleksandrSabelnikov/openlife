# Iteration 002 — Event-контракты

Статус: черновик для приёмки (EVENT_CONTRACTS_READY). База — существующий `activity.py` (durable phase observations, events limit 16, `ActivityStage`) и `avatar.py` (contract 1.0, 7 состояний). Этот документ **расширяет** контракты, не заменяя их; изменения — миграцией 0006+ и bump версии контракта.

## 1. Общие принципы

1. **Версия.** Каждое событие несёт `schema_version` (сейчас де-факто 1). Несовместимое изменение → новая версия; старые клиенты читают свою версию.
2. **Stable IDs.** `event_id` (UUID, idempotent-ключ), `recording_id`, `session_id`, `segment_id`, `insight_id` — стабильные, генерируются сервером. Клиент не генерирует ID доменов.
3. **Sequence scopes.** Монотонный `sequence` существует внутри **scope**: `recording:{id}` (обработка), `live:{session_id}` (аудио-чанки и partial/final). Sequence не глобальный; сравнение — только внутри scope.
4. **Dedupe.** Повтор события с тем же (scope, sequence) или тем же `event_id` — idempotent no-op. Клиент и сервер хранят last-ack по scope.
5. **User isolation.** События видны только владельцу recording/session (REST: bearer; MCP: scoped-токен; live: WS с auth). Чужой scope → `404` (не `403`, как в Phase 001).
6. **Frontend не выдумывает стадии.** UI рендерит только whitelist-стадии из контракта; неизвестная `stage`/`kind` → нейтральное состояние + лог. Запрещено додумывать «почти готово» по таймеру.
7. **Честность.** `partial` ≠ `confirmed`: partial может быть заменён/отменён; только `confirmed` (final) — источник истины в UI-таймлайне.

## 2. Формат события (единый)

```json
{
  "schema_version": 2,
  "event_id": "0190f8a2-…",
  "scope": "live:0190f8a1-…",
  "sequence": 1234,
  "kind": "segment.final",
  "stage": "processing",
  "status": "confirmed",
  "at": "2026-11-29T12:00:00Z",
  "payload": { }
}
```

- `status` — перечисление: **`confirmed` | `partial` | `error` | `retry`** (+`cancelled` для lifecycle).
  - `partial`: может измениться (live-транскрипт, стадия обработки до фиксации).
  - `confirmed`: зафиксировано (final-сегмент, готовая запись, применённая правка).
  - `error`: `payload.error_code` — стабильный код (`asr_failed`, `diarization_failed`, `storage_full`, `cancelled_by_user`, `processing_unavailable`, … — существующие коды pipeline + новые live-коды).
  - `retry`: `payload.attempt` (номер), `payload.next_run_at` (ISO) — как в activity сейчас.
- `stage` — whitelist (см. 4).

## 3. События обработки записи (scope `recording:{id}`)

Канал: `GET /api/v2/activity/{recording_id}` (существующий) — расширение payload; push-вариант (SSE) — опция Iteration 003 (контракт тот же).

| kind | status | payload | Значение |
| --- | --- | --- | --- |
| `recording.queued` | confirmed | `{position}` | в очереди |
| `stage.transcribing` | partial | `{}` | стадия (activity checkpoint) |
| `stage.diarizing` | partial | `{}` | стадия |
| `stage.extracting` | partial | `{}` | стадия |
| `stage.finalizing` | partial | `{}` | **новая** (AD-5) |
| `recording.ready` | confirmed | `{duration_s, language, speaker_count}` | готово |
| `recording.failed` | error | `{error_code, attempt}` | провал (retry-политика как сейчас: 3 повтора, backoff 30×n) |
| `recording.cancelled` | confirmed | `{}` | отмена (существующий cancel) |
| `recording.retry` | retry | `{attempt, next_run_at}` | повтор |

Стадии `stage.*` — **partial** до `recording.ready` (улучшение честности: сейчас стадии в events без статус-различия).

## 4. Whitelist стадий (frontend рендерит только их)

`queued → transcribing → diarizing → extracting → finalizing → ready` | `failed` | `cancelled`

Карта в UI (ru): `Очередь / Расшифровка / Говорящие / Извлечение / Итоги / Готово / Ошибка / Отменено`. Любая другая строка в `stage` → «Обновление…» (неизвестно ≠ ошибка).

## 5. Live-события (scope `live:{session_id}`)

Канал: WebSocket `/api/v2/live/session` (07). Те же поля формата 2.

| kind | status | payload | Значение |
| --- | --- | --- | --- |
| `session.accepted` | confirmed | `{server_rate_ok}` | сессия принята |
| `sequence.ack` | confirmed | `{sequence}` | чанки до sequence записаны durable |
| `sequence.gap` | confirmed | `{expected, got}` | запрошен resend |
| `segment.partial` | **partial** | `{seq_start, seq_end, text, window_id}` | может быть заменён |
| `segment.final` | confirmed | `{seq_start, seq_end, text, start_s, end_s, segment_id, provisional:true}` | закреплён; после batch-обработки `provisional:false` (уточнение) |
| `segment.updated` | confirmed | `{segment_id, text, start_s, end_s}` | уточнение после batch (те же границы) |
| `session.state` | confirmed/partial | `{stage}` | стадии live-состояний (ниже) |
| `session.expired` | confirmed | `{reason:"auto_stop"}` | auto-stop 30 мин → batch |
| `session.failed` | error | `{error_code}` | провал сессии |

**Live-стадии (whitelist):** `recording → paused → processing → ready | failed | cancelled`.
(`idle` и `requesting-permission` — клиентские, до сессии; в события не уходят.)

**Semantics partial/final:** `segment.partial` с тем же `window_id` — замена (клиент рендерит последнюю); `segment.final` по `window_id` — фиксирует окно; далее по этому `window_id` partial не приходит.

## 6. Чат-события (scope `chat:{request_id}`)

Существующий SSE (`POST /api/v2/chat`): события `request_started`, `completed`, `failed` (ADR 003). Расширение:
- `request_started` → `schema_version:2, event_id, status:"partial"`.
- `completed` → `status:"confirmed", payload:{result:Result}` (полный Result: kind/mode/claims/usage/reason).
- `failed` → `status:"error", payload:{error_code}`.
- **Не добавлять** raw-дельты LLM наружу (ADR 003 сохраняется: непроверенные дельты не уходят).

## 7. Интеграционные события (webhooks, 10)

Исходящий webhook: `{schema_version:2, event_id, scope, kind, status, at, payload}` — тот же формат; `kind` из перечня 10 (`recording.ready`, `task.created`, `daily_summary.ready`, …). Подпись — HMAC-SHA256 (`X-OpenLife-Signature`), `event_id` для dedupe на стороне получателя.

## 8. MCP

Read-only MCP (существующий `mcp.py`): результаты помечаются недоверенным текстом (статус-кво); в `result` — `schema_version` и scope-идентификаторы; новые события не меняют JSON-RPC-контракт (только payload-расширения, назад-совместимые).

## 9. Переход (0006+ миграции)

1. `recording_activity.events` — JSONB: добавить `status` в event-объекты (старые — `confirmed`), без break-change.
2. Новая таблица `live_sessions` (0006) + `live_chunks`-метаданные (данные чанков — файлы, не таблица).
3. Whitelist-стадий публикуется в `GET /api/v2/contracts/activity` (новый endpoint, JSON) — frontend тянет whitelist, а не хардкодит (опция; fallback — встроенный список).

## Статус

EVENT_CONTRACTS_READY: формат, scope/sequence, dedupe, isolation, status-модель, whitelist-стадий для обработки/live/чата/webhook/MCP зафиксированы; переход — без break-change (версионирование).
