# Iteration 002 — Архитектура интеграций

Статус: черновик для приёмки (INTEGRATION_ARCHITECTURE_READY). Базовый контракт — [docs/integration.md](../integration.md) (OpenAPI 3.1, bearer, `/api/v1|v2`). Здесь — правила для каждой интеграции: контракт, права, секреты, отзыв, граница данных.

## 1. Общие правила

1. **Секреты — только в конфигурации оператора** (env / read-only secret-mount), никогда не от конечного пользователя через UI, кроме OAuth-flow (Google) и webhook-URL+секрет (webhooks).
2. **Отзыв** — для каждой интеграции обязателен: отключение в Настройки → немедленный эффект (новые вызовы не уходят), уже переданные данные не возвращаются (фиксируется в UI-заметке — как для chat-consent).
3. **Граница данных:** наружу уходит только то, что заявлено интеграцией (таблица ниже) + только при действующем согласии; время и метаданные — с учётом retention-настройки.
4. **Внешние провайдеры — HTTPS + DNS pinning** (схема Phase 002/ADR 003: DNS разрешается перед соединением, IP фиксируется, Host/SNI сохраняются; переадресации и proxy отключены).
5. **НЕШТАТ** — возможная **будущая** интеграция (совместимый endpoint), не зависимость: контур полностью работоспособен без неё (статус-кво).
6. **Наружу по инициативе пользователя**: интеграции-уведомления (Telegram) и webhooks — только подписка + явный URL; push-инициативы без подписки запрещены.

## 2. Интеграции (контракты)

### 2.1 OpenAI-compatible (LLM/embeddings) — существующая, закрепляем

- **Контракт:** `OPENLIFE_LLM_MODE=external` + `OPENLIFE_COMPATIBLE_URL` (`…/v1`) + `OPENLIFE_LLM_MODEL`; embeddings — `OPENLIFE_EMBEDDING_PROVIDER=compatible` (384-мерный контракт). `/rerank` — опциональный.
- **Согласие:** отдельное, привязанное к scope `sha256(endpoint|model)` (`chat.py:external_scope`); отзыв → `insufficient`-фолбэк на extractive.
- **Секреты:** `OPENLIFE_COMPATIBLE_KEY_FILE` (read-only mount); UI-токен пользователя наружу **не** передаётся (только запрос с sources, после consent).
- **Граница данных:** вопрос + выбранные sources (выдержки транскриптов); предыдущие реплики чата не передаются (статус-кво).

### 2.2 Telegram (уведомления)

- **Назначение:** notify-only: «запись готова», «задача создана», «ежедневный итог готов». Не чат-интерфейс (MVP).
- **Контракт:** Bot API (outgoing HTTP, token оператора `OPENLIFE_TELEGRAM_BOT_TOKEN`); пользователь привязывает chat_id в Настройки (бот шлёт тест-сообщение → пользователь подтверждает).
- **Права:** только отправка сообщений в привязанный chat (send_message); нет inbound-обработки в MVP.
- **Секреты/отзыв:** token — оператор; chat_id — пользователя (хранится в настройках, удаляется кнопкой «Отключить Telegram» → немедленный эффект).
- **Граница данных:** текст уведомления (заголовок+ссылка на локальный URL), не содержание разговора; ссылка — opaque id.
- **Транспорт:** Dramatiq-задача `notify.telegram` (retry 3, backoff; упавший Telegram не блокирует обработку).

### 2.3 Google Calendar (контекст встреч)

- **Назначение (опционально, вне критического пути):** read-only список встреч → при live-записи/загрузке предложит «это встреча с …?» (контекст для карточки, не автозаполнение).
- **Контракт:** OAuth 2.0 (Google), scope `https://www.googleapis.com/auth/calendar.readonly`; token в `user_settings` (encrypted at rest — расширение privacy-модуля), refresh-flow с ротацией.
- **Секреты/отзыв:** client id/secret — оператор; refresh_token — пользователя; «Отключить Google Calendar» → refresh_token удаляется, доступ прекращается.
- **Граница данных:** наружу — только запрос к Google API (ничего не отправляется); из Google — summary/start/end/location/attendee-имена (имена — только для контекста карточки, не для memory без явного действия пользователя).
- **Деплой-требование:** публичный callback-URL (за оператором) — без него интеграция неактивна (честное состояние в UI).

### 2.4 Экспорт Markdown / JSON

- **Контракт:** `GET /recordings/{id}/export?format=md|json` (bearer, owner):
  - **MD:** человекочитаемый протокол (как DOCX: таймлайн с таймкодами, участники, решения, задачи, хайлайты) — тот же контент-контракт DOCX (существующий minutes).
  - **JSON:** машинный полный дамп: `{recording, transcript[{segment_id,start_s,end_s,speaker,text}], speakers[{label,renamed_by}], insights, tasks, highlights, provenance{asr_model,diarizer,processed_at}}` — версия формата `export_version:1`.
- **Права:** owner (или MCP `conversation:read`); **Граница:** экспорт — только свои данные; внешних ссылок на инфраструктуру внутри нет (кроме явной опции `include_urls`).
- **DOCX** — статус-кво, сохраняется.

### 2.5 Webhooks (исходящие)

- **Контракт:** пользователь создаёт endpoint в Настройки→Интеграции: URL (https, или http при явном флаге «локальный»), `secret` (HMAC-SHA256, `X-OpenLife-Signature` + `X-OpenLife-Timestamp`), subscription на виды событий (из 09: `recording.ready`, `task.created`, `daily_summary.ready`, …).
- **Доставка:** Dramatiq-задача; retry 5 (exponential 1–15 мин); payload — формат события 09 + `payload.recording_id/url` (opaque).
- **Дедуп:** `event_id` в payload (получатель дедуплицирует).
- **Отзыв:** удаление endpoint → новые события не уходят; доставка не блокирует обработку (fail-open, лог).
- **Безопасность:** SSRF-защита: URL не в RFC1918/loopback без явного локального флага; POST-only; body ≤ 64 КБ; timeout 10 с.
- **n8n:** подключается как обычный webhook-получатель (без отдельного адаптера) — покрывает сценарий «n8n-автоматизация».

### 2.6 MCP (read-only) — существующая, расширяем

- **Контракт:** `POST /mcp` (JSON-RPC, Streamable HTTP); scopes: `memory:read`, `conversation:read`, `timeline:read`, `tasks:read`, `summary:read`; opaque-токены (однократная выдача, 1–168 ч, `DELETE /api/v2/mcp/tokens/{id}`).
- **Инструменты (сверить с Omi-набором, 14):** `memory_search → POST /search`, `answer_with_sources → POST /chat (extractive)`, `get_conversation`, `get_timeline`, `get_tasks`, `get_daily_summary`. **Write-инструменты — не в MVP** (Omi имеет create/edit memory — у нас read-only по ADR 003).
- **Граница:** MCP-токен не принимает UI-эндпоинты и наоборот (статус-кво); результаты помечены недоверенным текстом.
- **Hermes Agent / Claude/Opencode и др.:** подключаются через MCP (Streamable HTTP) — без собственных адаптеров; НЕШТАТ — тем же путём, когда появится согласованный endpoint.

### 2.7 Hermes Agent (инфраструктурный, не продуктовая зависимость)

- **Что это (по AGENTS.md):** Hermes Agent v0.23.4 на `storage` — Telegram/Неша; маршрутизация: генерация → H100, голос/эмбеддинги → A30.
- **Связь с OpenLife:** (1) как **потребитель** OpenLife — через MCP (2.6) с собственным scoped-токеном; (2) как **операционный канал** (уведомления оператору) — через Telegram (2.2). Зависимостей в коде OpenLife на Hermes **нет**.
- **Правило:** OpenLife не требует Hermes для работы; отсутствие/падение Hermes не влияет на sценарии 1–14.

## 3. Матрица «наружу/внутрь»

| Интеграция | Направление | Данные наружу | Согласие | Отзыв |
| --- | --- | --- | --- | --- |
| OpenAI-compatible LLM/emb | out (опц.) | вопрос+sources | отдельное (scope endpoint+model) | scope-смена/удаление consent |
| GPU ASR (A30) | out (опц.) | аудио-файл (16kHz WAV) | отдельное (ASR GPU) | выключить в Настройках |
| Telegram | out | заголовок+opaque URL | привязка chat_id | отключить |
| Google Calendar | in | — (read-only) | OAuth | отключить (refresh_token) |
| Webhooks | out | событие 09 (выбор вида) | создание endpoint | удаление endpoint |
| MCP | in (read) | — | scoped-токен | удаление токена |
| n8n | out | через webhooks | через webhooks | через webhooks |
| НЕШТАТ | out (будущее) | как OpenAI-compatible | как OpenAI-compatible | как OpenAI-compatible |

## Статус

INTEGRATION_ARCHITECTURE_READY: контракты, права, секреты, отзыв и границы данных зафиксированы для всех 8 интеграций; НЕШТАТ — только будущая интеграция.
