# Iteration 002 — Матрица переиспользования компонентов

По всем исследованным проектам (ревизии/лицензии — в 03 и 14). Критерий: что реально применимо к OpenLife (модульный Python-монолит + React/Vite, CPU-first, self-hosted, без новых БД/микросервисов в MVP).

## 1. Аудио-захват и стриминг

| Источник | Компонент | Что берём | Вердикт |
| --- | --- | --- | --- |
| Omi `app/lib/services/sockets/pure_streaming_stt.dart` | WS-клиент: фреймы 20 мс, opus/pcm, keep-alive, `minBytesBeforeSend` | Протокол клиента: размер/каденс фреймов, keep-alive, порог мин. байтов | REFERENCE |
| Omi `routers/listen/*` (13 700 строк) | Сессионная архитектура: эпохи, replay-хвост, quota hold, deletion fence | Чертеж `/live` сессии: sequence-нумерация, recovery, idempotent-повтор | REFERENCE |
| Omi `utils/stt/parakeet_window.py`, `ARCHITECTURE.md` | Windowed STT: POST-окна `[anchor, now]`, sentence-anchored flush, force-flush по 2 с idle, bounded AGC | Алгоритм partial-окон под наш локальный ASR | REFERENCE |
| Meetily `audio/vad.rs`, `pipeline.rs` | Dual-path: полная запись + VAD-сегменты на ASR; shutdown drain+flush | Принцип dual-path в браузерной записи | REFERENCE |
| Meetily `audio/vad.rs` | VAD-параметры Silero: 30 мс чанки, 0.50/0.35, redemption 500/2000 мс, pad 300/400 мс, min-speech 250 мс | Стартовые константы нашего VAD | **TAKE** (значения) |
| Scriberr `AudioRecorder.tsx` | WaveSurfer + RecordPlugin (timeslice 1000 мс) → Blob | Fallback-режим записи (без стриминга) + UX волны | REFERENCE |
| Hyprnote `local-stt-server` | Loopback-сервис на эфемерном порту, lifecycle-события `ready{base_url}`, один `/listen` в 3 транспортах (WS/batch/SSE) | Контракт локального ASR-сервиса в нашем worker-контуре | **ADAPT** (контракт) |
| OpenLife (существует) | `audio.py` normalize (FFmpeg, allowlist), лимиты 320 МиБ/65 мин | Не менять; расширить под стриминг-чанки | TAKE (статус-кво) |

## 2. ASR / VAD / диаризация

| Источник | Компонент | Вердикт | Примечание |
| --- | --- | --- | --- |
| faster-whisper 1.2.1 | Основной ASR; large-v3-turbo int8 CPU (замер: RU WER 23.08%, RTF≈0.5) | **TAKE** | +пин `av<19` (баг baseline) |
| silero-vad v6 ONNX | VAD batch+stream; 576-вход (64 контекст + 512) + state [2,1,128]; RTF 0.002 | **TAKE** | onnxruntime уже в стеке; torch не брать |
| Sherpa ONNX + TitaNet-S (наш) | Диаризация CPU (DER 2.99/3.85%) | **TAKE** (статус-кво) | не менять в Iteration 003 |
| pyannote community-1 | Гated SOTA-диаризация, torch | REFERENCE | future final-pass при GPU-консенте + HF-токен оператора |
| whisperX | word-level timestamps (wav2vec2 alignment) | REFERENCE | только если потребуются word-timestamps (замер: в фоне) |
| Omi `local_vad.py` | Silero ONNX singleton, 512+64 контракт | REFERENCE | подтверждён нашим замером ONNX-direct |

## 3. Конверсации, память, задачи, итоги

| Источник | Компонент | Вердикт |
| --- | --- | --- |
| Omi `services/conversation_finalization.py`, `summary_debt_repair.py`, runbook «summary guarantee» | Finalization-пайплайн: conversation → summary → tasks → daily summary; guarantee + debt repair | REFERENCE (идемпотентные Dramatiq-задачи) |
| Omi `task_integrations.py` (Todoist, MS Tasks, 1200 строк) | Интеграции задач | REFERENCE (контракты OAuth) |
| Scriberr `SummaryTemplate` | Шаблоны итогов (промпт + include_speaker_info) | REFERENCE (экран Настройки/Итоги) |
| Meetily `summary/` (Ollama/OpenAI + templates, `summary_processes`) | Idempotent summary-процессы | REFERENCE (у нас — activity + retry) |
| Scriberr `webhook/service.go` | Webhook payload `{job_id,status,transcript}` | **TAKE** (паттерн, ~100 строк) |
| Omi `mcp/` (deprecated) + hosted | MCP tools: get/create/delete/edit memory, conversations | REFERENCE (сверить с нашим `mcp.py`) |
| OpenLife (существует) | Memories V2 + revisions, tasks V1, insights, hybrid search | TAKE (статус-кво) |

## 4. API / события / клиент

| Источник | Компонент | Вердикт |
| --- | --- | --- |
| Omi `AGENTS.md` (SSE-политики) | Дедлайны setup/first-event, heartbeat 20/150/2 с, bounded retry 3, typed error-протокол | REFERENCE (для `/live` и чата) |
| Omi `pure_socket.dart` + WAL manifest | Повтор недооставших батчей после перезапуска | **TAKE** (паттерн для браузерного reconnect) |
| Hyprnote `apps/api` (axum+WS+OpenAPI+rate-limit) | WS-контракты API | REFERENCE |
| assistant-ui `ChatModelAdapter` / `ExternalStoreAdapter` | Адаптер чата под `/api/v2/chat` (SSE), data/source-части для claims | **ADAPT** (timeboxed-прототип в Iteration 003; фолбэк — наш custom-чат) |
| assistant-ui `packages/ui` (shadcn) | Темизируемые компоненты | REFERENCE |
| OpenLife (существует) | activity.py (events limit 16, stages), avatar contract, `Prefer: return-existing` | TAKE (расширяем контрактами 09) |

## 5. Архитектурные решения (что НЕ берём)

| Отказ | Почему |
| --- | --- |
| Firebase/Firestore/GCS/FCM (Omi) | Наш стек — PG+S3; замена Firestore = переписать 60–70% их бэкенда |
| Pinecone, Neo4j (Omi) | pgvector + Postgres-сущности уже есть |
| Stripe/IAP, referrals, paywall (Omi) | Не MVP |
| Flutter/Tauri/Rust-оболочки (Omi app, meetily, hyprnote) | MVP — веб; Rust-аудио-стек (aec/agc/denoise) — для будущих десктоп/мобайл |
| Go job queue (Omi backend-go) | Dramatiq + Postgres уже есть; их conformance-кит (kill-and-restart) — как тест-паттерн |
| Whisper.cpp/whisper-rs (meetily, hyprnote) | faster-whisper (CT2) уже в стеке, замерен |
| Torch в основной образ (pyannote, whisperX, silero pip) | RAM ≤ 4 ГиБ; ONNX-путь подтверждён |
| Multi-провайдер STT fallback-chain (Omi: parakeet/soniox/modulate) | Для MVP один локальный + один GPU-дублёр; цепочка из 4 вендоров — избыток |

## 6. Итог: что реально входит в Iteration 003+

TAKE (код/значения): VAD-константы Silero (meetily), 576/state-контракт ONNX VAD, large-v3-turbo как CPU-модель, webhook-паттерн (Scriberr), WAL-retry (Omi), статус-кво (faster-whisper, Sherpa, memories/tasks, activity).

ADAPT (контракты с переосмыслением): local ASR-сервис (hyprnote: loopback+events), partial-окна (Omi windowed), assistant-ui адаптер чата.

REFERENCE (дизайн, без копирования): session policy/эпохи/replay (Omi), finalization+guarantee (Omi), dual-path (meetily), capability-реестр моделей (Scriberr), SSE-политики (Omi), MCP-набор инструментов (Omi).

REJECT: облачный стек Omi, мобильные оболочка, Go/Rust-компоненты, torch-стек в MVP.

## Статус

COMPONENT_REUSE_MATRIX_READY: по каждому компоненту 9 проектов — вердикт с обоснованием и лицензией.
