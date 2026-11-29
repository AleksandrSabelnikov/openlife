# Iteration 003 — Аудит фактического состояния (Iteration A)

Дата: 2026-11-29. Метод: чтение исходного кода, `git status`, прогон базовых проверок, живой стек `openlife` на `:8080`.

## 1. Подтверждение статуса SOFTWARE_PHASE_001_PASS

| Факт | Подтверждение |
| --- | --- |
| Репо, ветки | `main` = `c46c34b` («Initial commit», только `LICENSE`). Всё остальное дерево — **untracked** (27 файлов верхнего уровня, `docs/`, `openlife/`, `web/`, `migrations/`, `tests/`, `scripts/`). Ветки: только `main`. |
| Базовые проверки (2026-11-29) | `uv run ruff check .` — «All checks passed!`; `uv run pytest -m 'not integration and not real_ai' -q` — **28 passed** (6,7 с); e2e Playwright `OPENLIFE_E2E_URL=http://localhost:8080 npm --prefix web run smoke` — **3 passed** (10,9 с); `/readyz` = `{"status":"ready"}`; все 8 контейнеров healthy. |
| Phase 002 (по `docs/phase-002.md`, `16-gpu1-wiring.md`) | Локальный чат (llama.cpp qwen2.5-1.5b), MCP-сервер read-only, квалификация Phase 002 — пройдены локально; позже — подключение A30 (ASR/embedding/rerank) и H100 (LLM 27B) с доказательствами (WER 0%, grounded-ответы, usage от провайдера). |

## 2. Что реально реализовано (по коду)

### Backend (FastAPI + SQLAlchemy 2 + Alembic + Dramatiq/Redis + S3 + PostgreSQL/pgvector)
- **Авторизация** (`openlife/auth.py`): Argon2id (`time_cost=3, memory_cost=64 МиБ, parallelism=2`), непрозрачные bearer-токены (хеш в `logins`, срок 24 ч), dummy-verify против email-перуменерации. **Нет**: восстановление/смена пароля, сессии-список, удаление аккаунта, профиль (имя/язык/часовой пояс).
- **Аудио-конвейер** (`audio.py`, `ingestion.py`, `pipeline.py`, `worker.py`): idempotent-загрузка (320 МиБ / 65 мин, `Idempotency-Key`), FFmpeg-нормализация (mono 16 kHz, whitelist протоколов/форматов), faster-whisper local **или** remote ASR (A30, opt-in scope-согласие), опциональная ONNX-диаризация (sherpa-onnx), per-segment извлечение (regex-задачи, @/#-сущности), rule-based insights (decision/agreement/deadline/project/person/open_question/task + polarity + конфликты), эмбеддинги (local FastEmbed 384 **или** compatible 2560 A30), pgvector + гибридный поиск (tsvector `simple` + cosine + fail-open rerank A30), retry/cancel с устойчивыми снапшотами (`RecordingActivity`), повторное использование идентичных файлов (`RecordingReuse`).
- **Память**: `memories` (384→2560, миграция 0006), `insights` с ревизиями и dedup-fingerprint, `memory_sources`, evidence (`asr_excerpt`/`user_edited`/`reported_speech`), редактирование/удаление, `reindex.py`.
- **Чат** (`chat.py`, `api_v2.py`): retrieval → LLM (JSON-строго, `extra=forbid`) → верификация цитат по сегментам → `grounded/insufficient/unavailable`; **SSE** (`avatar`/`stage`/`answer`, envelope `schema_version/run_id/sequence`); consent-scope по endpoint+модели; INJECTION-фильтр транскриптов; local (llama.cpp loopback) / external (H100 relay) / off.
- **MCP** (`mcp.py`): JSON-RPC 2.0 `/mcp`, scoped bearer-токены `olm_*` (5 read-only scopes), `tools/list|call`, защита от browser-origin.
- **Протокол** (`minutes.py`): extractive DOCX (собственная ZIP-сборка, без python-docx) + JSON-preview; выдержки с таймкодами.
- **Media** (`media.py`): стрим оригинала (attachment), `transcript.txt`.
- **Приватность** (`privacy.py`): consent-версии (policy-хеш от endpoint+модели), каскадный purge + `ObjectDeletion`, retention (из ingest-даты), очистка протухших логиров.
- **Наблюдаемость**: `technical.py` (log без перс-данных), `/healthz`, `/readyz`, activity-снапшоты.

### Frontend (React 19 + TS + Vite 7, один экран без роутера)
- `app.tsx` (447 строк): 5 разделов (Главная/Диалоги/Память/Задачи/Настройки) одним state-переключателем; авторизация — карточка (до входа только логотип+карточка); topbar с центрированным логотипом и hover-меню (сделано 2026-11-29); загрузка с прогрессом и uncertain-восстановлением; обработка через polling-снапшоты (1,7 с) с cancel/retry; chat (extractive/llm), память и задачи (edit/удаление/статусы), настройки (consent, retention, GPU-ASR), minutes + расшифровка.
- **Нет**: роутер/прямые URL, живой записи с микрофона, страницы-разделов, глобального поиска, уведомлений, темы (только prefers-color-scheme), публичного сайта, admin, onboarding.
- Tailwind v4 уже в devDependencies + vite-плагин (базовые стили — свои CSS-токены, Tailwind-классов в разметке мало).
- nginx: rate-limit auth (5 r/s, burst 10), CSP, проксирование /api, /mcp, SSE-chat с `proxy_buffering off`, 320 МБ на загрузку, SPA-fallback.

### Инфраструктура
- `compose.yaml` (db/redis/s3/migrate/api/worker/scheduler/web) + `compose.intelligence.yaml` (llama.cpp + diarization-веса) + `compose.whisper-gpu.yaml` (A30 ASR) + `compose.test.yaml`. Read-only rootfs, cap_drop ALL, no-new-privileges, `models` volume.
- CI: `.github/workflows/quality.yml`. Скрипты: configure (генерация .env 0600), test-env, fetch-моделей/аудио, check-secrets.

## 3. Частично реализовано / демонстрация / отсутствует

| Область | Статус |
| --- | --- |
| Живая запись с микрофона | **Отсутствует** (только upload). Спецификация §16 — главная фича. |
| Публичный сайт, legal-страницы, SEO/OG | **Отсутствуют** (SPA на `/` сразу приложение). |
| Password recovery / смена пароля / сессии / удаление аккаунта | **Отсутствуют** (auth только register/login/logout). |
| Onboarding | **Отсутствует** (новому пользователю сразу главная с загрузкой). |
| Today (хронология дня, статистика) | **Отсутствует** (есть `/timeline` API и «Мои записи» в Главной). |
| Карточка разговора (плеер, вкладки, транскрипция-синхронизация) | **Частично**: протокол + расшифровка есть; плеера, waveform, переименования разговора, избранного, экспорта MD/JSON нет. |
| Глобальный поиск (Ctrl+K, категории) | **Отсутствует** (есть `/search` по памяти и `/search` v2 hybrid). |
| Задачи: состояния, дедлайны, ручное создание | **Частично**: 4 статуса (suggested/accepted/done/dismissed), нет in_progress/дедлайна/assignee/приоритета/ручного создания (segment_id обязателен). |
| Chat: режимы (по разговору/периоду), история | **Частично**: period-фильтры есть, история диалогов — нет, по одному разговору — нет. |
| События/уведомления (SSE, уведомления) | **Частично**: SSE только chat; обработка — polling; уведомлений нет. |
| Экспорт (MD/JSON/DOCX/TXT), webhooks | **Частично**: DOCX + TXT есть; MD/JSON/webhooks нет. |
| Agent runtime (Hermes) | **Спроектирован** (ADR 003), реализация — следующая итерация. |
| Админ-консоль, учёт использования | **Отсутствуют**. |
| Токены LLM в usage | **Частично**: usage возвращается в ответе чата, нигде не накапливается. |
| Миграция на роутер/фичи-структуру | **Отсутствует** (один app.tsx). |
| Тема (dark primary + light, системная) | **Частично**: только prefers-color-scheme, свой набор токенов. |

## 4. Технические долги

1. **PyAV** — локальный ASR-fallback не декодирует часть форматов (зафиксировано в Iteration 002; пин `av<19` ещё не сделан — faster-whisper тянет `av` как зависность, в worker-образе). Статус 2026-11-29 (после Iteration 003): пайплайн передаёт faster-whisper заранее декодированный PCM (FFmpeg-нормализация + модуль `wave` в `openlife/models_gateway.py`), поэтому PyAV в рабочем пути не используется и пин `av<19` не обязателен; зависность остаётся транзитивной.
2. **Коммит дерева** — всё untracked; нет снапшота состояния. Статус 2026-11-29: закрывается коммитом Iteration 003.
3. **restart-политики** compose — не заданы (worker/api падают и не перезапускаются).
4. `web/tf.tsx` — артефакт (дубли SettingsSection), не импортируется; убрать при рефакторе.
5. Старые записи (384-dim) — векторы удалены миграцией 0006; dense-поиск по ним выключен (лексика работает).
6. `Recording` не хранит длительность аудио (только size_bytes) — для Today/usage нужен `duration_seconds`.
7. `Task.segment_id` обязателен — ручные задачи невозможны без рефактора (nullable + origin).
8. Frontend: токен не сохраняется (refresh страницы → выход); нет direct-URL.

## 5. Блоker'ы и ограничения

- Нет SMTP → email-верификация и сброс пароля только в «self-hosted»-режиме (токен в ответе, задокументировать).
- GPU-сервисы (A30/H100) — на tailnet, без авторизации; URL-политика (pin-IP, tailnet-only http) — штатный механизм.
- H100-профиль меняется оператором (Huihui ↔ официальный Qwen) → chat-scope меняется → повторное согласие (статус-кво).
- Не входить в production без отдельной квалификации (явно по спецификации §3/§48).

## 6. Решение

1. **Iteration A (этот документ + 02-research.md)** — подтверждена; референсы исследованы (см. 02).
2. Далее — последовательная реализация итераций B…H по спецификации: brand/shell → identity → main product → intelligence → integrations → agent → platform → qualification. Архитектурные решения — в `03-architecture.md`.
