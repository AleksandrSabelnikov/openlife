# Исследование Omi (BasedHardware/omi)

**Ревизия:** `0c0d83a79c5936ec1cb8bf23b607199feac9a5a3` (2026-11-28, «SCA-3804: restore release-floor…»)
**Лицензия:** MIT (`LICENSE`, «Copyright (c) 2024 Based Hardware Contributors»)
**Клон:** `/home/otto/project/research/openlife-iteration-002/omi` (внешний по отношению к OpenLife)

## 1. Обзор репозитория

Продукт — коммерческая AI-помощник на слух: Flutter-приложение (мобайл), Rust/Tauri-десктоп, Next.js веб + отдельный `web/admin`. Бэкенд — **Python 3.11 FastAPI** (`backend/main.py`, 45+ роутеров, ~100 файлов в `routers/`) плюс **Go** (`backend-go/` — новая надёжная очередь задач на Postgres, миграция «state families» по одной; pgx + Firestore-клиент + Prometheus, Go 1.27).

Стек данных: **Firestore** (основное хранилище, шифрование на уровне домена через декораторы `database/helpers.py`), **GCS** (оригиналы аудио/фото), **Pinecone** (`database/vector_db.py` — семантический поиск), **Neo4j** (`database/knowledge_graph.py`), **Redis** (кэш, rate-limit Lua-скриптами, pub/sub, locks). Аутентификация — **Firebase Auth** (Google/Apple OAuth) + session tokens; push — FCM. Биллинг — Stripe + IAP. Деплой — GCP (Cloud Run, GKE, Cloud Tasks, Modal для GPU-батчей).

STT (по `backend/AGENTS.md` и `backend/.env.template`): **hosted Parakeet** (свой рантайм `backend/parakeet/`), **Soniox**, **Modulate** (Velma, включая batch LID), **Deepgram (ретирован 2026-08-27)**; fallback-цепочки и demand-роутинг в `backend/utils/stt/` (~100 файлов). VAD — **локальный Silero VAD v6 ONNX** (`utils/stt/local_vad.py`, `assets/silero_vad.onnx`). Диаризация — отдельный сервис `backend/diarizer/` (свой batch-pipeline: `batch_pipeline.py`, `final_pass.py`, `embedding.py`, voiceprints в `utils/stt/speaker_*.py`), есть `HOSTED_DIARIZATION_API_URL` и `HOSTED_NEMOTRON_DIARIZATION_API_URL`. LLM: OpenAI (основной), Gemini/Anthropic (desktop chat), свой `llm_gateway/` (Luna) с circuit breaker, Perplexity sonar-pro для веб-поиска.

Тесты: `backend/tests/` (unit + integration), `contract_tests/`, `benchmarks/`, replay-харнесы (`backend/testing/replay_harness_*`), Firestore-эмулятор для правил и транзакций (`make dev-up`, `PROVIDER_MODE=offline` — режим с фейковыми провайдерами и файловым хранилищем, работает без облака). CI — GitHub Actions + Codemagic (мобайл).

## 2. Аудио-пайплайн (live)

**Клиент (Flutter),** `app/lib/services/sockets/pure_streaming_stt.dart` (723 строки):
- WebSocket (`wss`) на `/v4/listen`; аудио — бинарные кадры (opus или pcm8 8 kHz, моно) + JSON-обёртки; keep-alive; `minBytesBeforeSend`; transcoder для opus-фреймов (`utils/audio/audio_transcoder.dart`); base64 PCM в JSON при отправке батчами `{'mimeType':'audio/pcm;rate=…','data':…}`.
- Recovery: WAL-манифест повторных отправок (`app/lib/backend/http/api/wal_retry_manifest.dart`) — повтор недооставленных аудиобатчей после перезапуска/обрыва.

**Сервер (Python),** `backend/routers/listen/` — 27 модулей, ~13 700 строк; контракт сессии — `ListenRequest` (`contracts.py`): language, sample_rate, codec, channels, `conversation_timeout` (120 с), `conversation_role` (ambient/meeting), `client_conversation_id`, `vad_gate`, `speaker_auto_assign`, `local_preview` (клиент рисует локальный превью, сессия без cloud STT допустима).
- `receiver.py` (3066 строк): входные WS-кадры, декодирование opus (кадры 20 мс), `LiveAudioArchive`, quota hold, replay-хвост `_replay_live_tail: deque[TailPacket]`, rebuild-эпохи колбэков.
- `transcripts.py` (1827): нормализация транскриптов, сегменты.
- `speakers.py` (1531): voiceprint-сопоставление, обучение (`acknowledged_teaching`), автоприсвоение.
- `stt_callbacks.py`: фабрики колбэков partial/final; `legacy_recovery.py`, `boundary_poll.py`, `capture_merges.py` — восстановление после обрывов, merge дублей.
- `policy.py` / `config/policy/listen.py` — политика сессии; `watched_stream.py` — наблюдение за состоянием клиента.
- `utils/stt/ARCHITECTURE.md` (ключевой документ): live-путь `receiver → streaming (provider sockets, fallback) → vad_gate → speaker_identity → transcripts → speakers`. Windowed live STT: POST-окна `[anchor, now]` с sentence-anchoring (`parakeet_window.py`, `window_anchor.py`), VAD `finalize()` как soft-pause, force-flush по 2 с idle, PCM-буфер = 2 max-context окна + 2 pace интервала (60 с / ~1.9 МБ), bounded AGC (0.8 full-scale, 4× cap). Fallback провайдера — решение на соединении и mid-session; «мёртвые» провайдеры исключаются из сессии; каждый новый провайдер = новая speaker-эпоха.
- Batch-путь (до-записанные файлы): `routers/stt.py`, `batch_pipeline.py`, `backend/parakeet/` (GPU-пул, `batch_pressure.py` — admission по quorum реплик), `pre_recorded.py` (deadlines, health).

**Вывод:** зрелейшая живая стриминг-архитектура, которую мы видели: эпохи, replay-хвосты, anchor-окна, VAD-gate, quota hold. Но ~13–20 тыс. строк оркестрации под Firestore/GCP.

## 3. Компоненты

| Компонент | Где | Назначение | Вердикт |
| --- | --- | --- | --- |
| FastAPI-бэкенд, роутеры | `backend/main.py`, `routers/` | 100+ доменных роутеров, middleware, 45+ регистраций | REFERENCE (разделение доменов) / REJECT (объём) |
| Listen-сессия (WS) | `routers/listen/*` | live-аудио → partial/final → сегменты, 13 700 строк | **REFERENCE** (дизайн) — ADAPT как чертеж для нашего `/live` WS |
| STT-провайдеры + fallback | `utils/stt/*` | Parakeet/Soniox/Modulate/Deepgram, resilient socket, windowed POST | REFERENCE (fallback-цепочка, epoch-per-provider) |
| VAD | `utils/stt/local_vad.py`, `assets/silero_vad.onnx` | локальный Silero v6 ONNX, 512-sample окна (32 мс @16 кГц) + 64-sample контекст-хвост | **TAKE** (подход/константы) — сам Silero берём из silero-vad |
| Диаризация | `backend/diarizer/*`, `utils/stt/speaker_*.py`, voiceprints | свой batch-pipeline + hosted NeMo-варианты, голосовые отпечатки | REFERENCE (batch final-pass, «final pass diarizer» по фазе) — у нас Sherpa TitaNet-S |
| Конверсации | `routers/conversations*.py`, `database/conversations.py` | CRUD, merge, шифрованные сегменты, фото, статус обработки | REFERENCE (finalization: `services/conversation_finalization.py`) |
| Итоги/самообязательства | `action_items.py`, `conversations_v3_tasks.py`, `task_integrations.py` (Todoist, MS Tasks, 1200 строк) | задачи с датами, статусами, синк в Todoist/MS | REFERENCE (схема задач + интеграции) |
| Итоги дня | `daily_summary_e2e.py`, `config/daily_summary_depth.py`, `services/summary_debt_repair.py`, runbook `daily-summary-cutover.md` | ежедневные резюме с «guarantee»-механикой и ремонтом долгов | REFERENCE (summary guarantee + debt repair) |
| Память | `routers/memories.py`, `memory_product.py`, `database/memories.py` | факты/learnings, категории, visibility, шифрование, Pinecone-поиск | REFERENCE (категории/visibility) — храним в Postgres+pgvector |
| Чат | `routers/chat*.py` (14 файлов), `llm_gateway/` | tool use, voice messages, файлы, SSE с дедлайнами (setup 25 с, retry 3, heartbeat 20/150/2 с), typed errors `X-Omi-Chat-Failure-Protocol` | REFERENCE (SSE-политики, circuit breaker в `llm_gateway`) |
| MCP | `mcp/` (Python stdio, deprecated), hosted `api.omi.me/v1/mcp`, `routers/mcp.py`, `mcp_sse.py` | tools: get/create/delete/edit memory, conversations | **REFERENCE** (поверхность tools + scoped-ключи `omi_mcp_…`) |
| Web | `web/frontend/` (Next.js + Radix/shadcn), `web/admin/` | веб-приложение | REFERENCE (не наш стек — Vite SPA) |
| Мобайл | `app/` (Flutter, `pubspec.yaml`) | Firebase auth/messaging/crashlytics, google/apple sign-in, Intercom, PostHog, IAP | REFERENCE (WAL-retry-манифест, capture schema) |
| Десктоп | `desktop/` (Rust/Tauri: Cargo, macos/windows) | macOS/Windows клиент | REJECT (нет десктопа в MVP) |
| backend-go | `backend-go/` | надёжная очередь на Postgres, conformance-кит (261 кейс, kill-and-restart, load) | REFERENCE (kill-and-restart тесты очереди) — у нас Dramatiq |
| Синхронизация | `routers/sync.py` (1500 строк), `pusher/` | device sync, FCM push | REFERENCE (WAL-подход) |
| Данные | `database/` (25+ модулей), `migrations/` | Firestore-коллекции, шифрование по уровням защиты | REFERENCE (уровни защиты данных) |
| Биллинг/маркетинг | Stripe, IAP, referrals, paywall (`web/paywall/`) | коммерция | REJECT |

## 4. Firebase / облачные зависимости (изолированно)

| Зависимость | Где используется | Что нужно заменить для self-hosted | Сложность |
| --- | --- | --- | --- |
| Firebase **Auth** | `routers/auth.py` (Google/Apple OAuth, сессии), `firestore.rules` (auth.uid) | наша Argon2 + bearer (уже есть) | средняя — затронуты правила доступа |
| **Firestore** | всё хранилище (`database/_client.py` singleton), правила, транзакции, indexes | PostgreSQL (уже есть) | **высокая** — весь бэкенд завязан на документную модель и транзакции |
| **GCS** | оригиналы аудио/фото, `LIVE_AUDIO_ARCHIVE` | SeaweedFS/S3 (уже есть) | низкая (бoto3-совместимый интерфейс) |
| **FCM** (firebase_messaging) | push-уведомления | Web Push / Telegram (наш вариант) | низкая |
| **Pinecone** | `database/vector_db.py` | pgvector (уже есть) | низкая |
| **Neo4j** | `database/knowledge_graph.py` | Postgres-связи (entities уже есть) | средняя |
| Cloud Run / GKE / Cloud Tasks / Modal | деплой, GPU-пул Parakeet | Compose (наш) + Dramatiq + опц. GPU-сервис | низкая для MVP |
| Stripe / IAP | биллинг | вне MVP | — |
| **Cloud STT**: Parakeet (hosted, свой `backend/parakeet/`), Soniox, Modulate, Deepgram (ретир.) | live + batch STT | local faster-whisper (+GPU Whisper Turbo) | **высокая** — весь `utils/stt/` завязан на vendor-сокеты |
| **LLM**: OpenAI, Gemini, Anthropic, Perplexity; `llm_gateway` (Luna) | chat, итоги, память | локальная llama.cpp / OpenAI-compatible (уже есть) | средняя — заменить провайдеры, взять политики SSE |

**Вывод:** Firebase не «портится» как единый кусок — Firestore и Auth пронизывают весь Python-бэкенд. Тащить Omi целиком с заменой Firebase — переписать ~60–70% кода; поэтому стратегия: **дизайн-заимствование** (session policy, VAD-gate, windowed STT, replay, finalization, summary guarantee, MCP-контракт) + точечный TAKE чистых self-contained модулей (local VAD-константы, WAL-манифест).

## 5. Мобайл (Flutter)

Захват: микрофон → кадры 20 мс → opus/pcm8 → WS `/v4/listen`; опц. локальный превью (`local_preview` — клиент рисует свой live-транскрипт без cloud STT). Фоновая работа через стандартные Flutter-сервисы; e2e-тесты в `app/e2e/`. Для MVP (веб) берём как **ссылку** на протокол клиента.

## 6. Тесты и воспроизводимость

`make lane-backend` (typecheck), `make setup-backend` (locked venv), `PROVIDER_MODE=offline make dev-up` (офлайн-режим: фейковые провайдеры, файловое хранилище, без облачных кредов), `firebase emulators:exec` для правил/транзакций памяти, replay-харнесы STT-wire-fidelity (`backend/testing/replay_harness_stt_wire_fidelity/run.sh`), `contract_tests/`. Полноценный прогон без облака — только offline-харнес + эмулятор; live-сценарии требуют кредов.

## 7. Лицензии

- Корень: **MIT**.
- Зависимости при потенциальном копировании Python-кода: onnxruntime (MIT), opuslib (MIT), fastapi (MIT), firebase-admin (Apache-2.0), pinecone-client (Apache-2.0) — все совместимы с нашим Apache-2.0.
- Silero VAD ONNX-модель: MIT (Silero).
- NOTICE-файлов в корне нет; атрибуция MIT-авторства «Based Hardware Contributors» обязательна при копировании.

## 8. Итоговая матрица

| Компонент | Где | Вердикт | Лицензия | Ключевой риск |
| --- | --- | --- | --- | --- |
| Live-сессионная архитектура (WS, эпохи, replay, quota) | `routers/listen/*` | REFERENCE | MIT | объём; Firestore в контрактах |
| Windowed STT (anchor-окна, force-flush, AGC) | `utils/stt/parakeet_window.py`, `ARCHITECTURE.md` | REFERENCE | MIT | завязано на vendor-сокеты |
| Локальный Silero VAD | `utils/stt/local_vad.py` | **TAKE** (константы/подход) | MIT | — |
| WAL-манифест повторной отправки | `app/lib/backend/http/api/wal_retry_manifest.dart` | **TAKE** (паттерн) | MIT | Flutter→TS адаптация |
| Finalization conversations → summary → tasks | `services/conversation_finalization.py` | REFERENCE | MIT | LLM-провайдеры |
| Summary guarantee / debt repair | `services/summary_debt_repair.py`, runbook | REFERENCE | MIT | — |
| MCP tools + scoped-ключи | `mcp/`, `routers/mcp*.py` | REFERENCE | MIT | hosted-версия deprecated |
| Todoist/MS Tasks интеграция | `task_integrations.py` | REFERENCE | MIT | OAuth-флоу |
| Firestore/GCS/Pinecone/Neo4j/FCM/Stripe | `database/`, `firebase.json` | REJECT (для MVP) | — | замена = переписать |
| Flutter-мобайл | `app/` | REFERENCE | MIT | Firebase SDK, IAP |
| Go job queue + conformance-кит | `backend-go/` | REFERENCE | MIT | Go в стеке не планируем |
| Десктоп Tauri | `desktop/` | REJECT (MVP) | MIT | — |

## 9. Что конкретно заимствуем в OpenLife (кандидаты в backlog)

1. **VAD-контракт стриминга**: 32 мс окна @16 кГц + 64-sample контекст-хвост (из `local_vad.py`) для нашего browser-capture → Silero.
2. **Аудио-фрейм 20 мс + keep-alive + `minBytesBeforeSend`** из `pure_streaming_stt.dart` для WS-протокола браузера.
3. **WAL-манифест** повторной отправки недооставших батчей (reconnect-устойчивость).
4. **Windowed-подход** к partial STT (окна `[anchor, now]`, sentence-anchored flush, 2 с idle force-flush) как чертёж для нашего partial-контура (с локальным faster-whisper).
5. **Finalization-пайплайн**: conversation → summary → action items → daily summary как отдельные идиотные (idempotent) задачи Dramatiq с retry и «guarantee».
6. **MCP-поверхность**: read-only tools (search/answer/transcript) + scoped opaque-ключи — у нас уже набросок (`openlife/mcp.py`), сверить инструменты с Omi-набором.
7. **SSE-политики чата**: дедлайны setup/first-event, heartbeat, bounded retry, typed error-протокол.
8. **Kill-and-restart / replay-тесты** очереди (концепция conformance-кита) для нашей проверки worker-восстановления.
