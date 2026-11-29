# Iteration 003 — Исследование открытых проектов (Iteration A)

Дата: 2026-11-29. Метод: чтение GitHub (API + raw), без клонирования. Решения: TAKE — берём код/схему; ADAPT — адаптируем паттерн; REFERENCE — ориентир; REJECT — не берём.

## Снимок референсов

| Проект | Ревизия main | Активность | Лицензия |
| --- | --- | --- | --- |
| BasedHardware/omi | `13058a1` (2026-11-29) | очень высокая | MIT |
| Zackriya-Solutions/meetily | `2166bc6` (2026-11-14) | умеренная | MIT (CE «MIT forever»; PRO — закрытая надстройка) |
| plainspace/hyprnote (форк fastrepl/anarlog) | `58040f6` (2026-05-25) | затухает (основная разработка — в закрытом char) | MIT |
| rishikanthc/Scriberr | `a353078` (2026-09-20) | пауза (соло-разработчик) | MIT |
| assistant-ui/assistant-ui | `38e653b` (2026-11-29) | очень высокая | MIT |
| NousResearch/hermes-agent | `0e389af` (2026-11-29) | очень высокая | MIT |

Веса моделей в референсах — под своими лицензиями (Whisper — MIT, NVIDIA Parakeet/Sortformer — Apache-2.0, pyannote 3.1 — MIT но gated HF-токен, Silero VAD — Apache-2.0). Копируем только код/схемы/паттерны, веса не берём.

## Матрица решений

| Компонент OpenLife | Решение | Источник | Что конкретно |
| --- | --- | --- | --- |
| Иерархия данных разговор→сегменты→наблюдения→память | ADAPT (уже есть, расширяем) | Omi (episodes → enrichment → memories) | Our `recordings → transcript_segments → insights/memories` совпадает; берём принцип «границы эпизода — по данным, не таймауту» (Omi `boundary_evidence.py`) на будущее разделение длинных записей |
| Draft/commit сегментов (live) | ADAPT | Omi `committed_words.py`, `window_anchor.py` | При live-транскрипции (следующая итерация): provisional не пишется в БД, commit только подтверждённых слов |
| Word-level схема | ADAPT (запас) | Hyprnote `wordSchema {text,start_ms,end_ms,channel,speaker}` + `speakerHintSchema` | Схема для будущей word-level транскрипции и точечных ручных поправок диаризации |
| Сессия + участники + CRM-граф | ADAPT (частично) | Hyprnote `session/human/mapping_session_participant {source: manual\|auto}` | Our `speakers` + `display_name` — уже это в минимальном виде; авто-привязку к календарю/контактам — не на этом этапе |
| Status-машина обработки + JSONB-снимок | ADAPT (уже есть) | Scriberr `TranscriptionJob {status, params, executions}` | Our `RecordingActivity`-снапшоты — аналог; паттерн zombie-recovery («processing → failed при рестарте») — у нас `upload_failed` по retention (покрывает) |
| SSE-прогресс per-job | ADAPT | Scriberr `sse/broadcaster.py` (per-job подписки, heartbeat, неблокирующий fanout) | Реализуем `GET /api/v2/activity/{id}/events` (SSE, envelope по §27 спеки) |
| Webhook `callback_url` | ADAPT | Scriberr webhook | `webhooks` таблица + доставка из worker (HMAC-подпись) |
| Speaker rename без перезапуска | ADAPT (уже есть) | Scriberr `SpeakerMapping` | Our `PATCH /conversations/{id}/speakers/{label}` — то же самое |
| Аудио-плеер + waveform | REFERENCE | Hyprnote (wavesurfer), Meetily (segments c `audio_start_time/end`) | Берём паттерн «сегмент хранит таймкоды, клик = перемотка» (у нас уже есть); waveform считаем сервером (peaks.json в S3), клиент — canvas, без wavesurfer (нет доказанной необходимости) |
| Чат: parts-union, streaming, tool-UI | ADAPT | assistant-ui `core` (parts со статусами), `external-store runtime`, `assistant-stream` wire-формат | Не тащим зависимости: наш SSE-контракт (`avatar/stage/answer`) уже близок к wire-формату; расширяем envelope до `event_id/type/payload` по §27; parts-статусы (streaming/ready/error/aborted) — копируем как типы UI |
| Agent: реестр тулзов + approval gates + run-events | ADAPT | hermes-agent `tools/registry.py`, `model_tools.py`, `tools/approval.py` (consent once/session/always, request_id-карточки, fail-closed), `api_server_runs.py` (durable runs: 202 + run_id + SSE + `waiting_for_approval`) | Реализуем компактный внутренний agent runtime (разрешённые read-only тулзы + `propose_task` как approval-gate), события `agent.*` по §27. Hermes-адаптер — отдельная итерация (REFERENCE) |
| Чанкование длинного транскрипта (chunk/overlap) | ADAPT | Meetily `transcript_processor.py` (5000/1000, агрегация секций) | Для LLM-суммаризации на 65-минутных записях, если потребуется генеративный протокол |
| Разделение 48 kHz запись / 16 kHz STT | ADAPT | Meetily `docs/architecture.md` | Браузерная запись в нативном качестве MediaRecorder; нормализация до 16 kHz уже в FFmpeg-шаге |
| Rich-редактор заметок (Tiptap/Blocknote) | REFJECT (этап) | Hyprnote/Meetily | Markdown-first без rich-редактора: транскрипции и заметки — текст; rich-редактор не нужен для MVP |
| Firestore/GCP, Neo4j, Pinecone, Flutter/Tauri | REFJECT | Omi/Meetily | Оставляем PostgreSQL/pgvector/React; отдельный pusher-сервис не вводим (SSE в API достаточно) |
| Tauri desktop | REFJECT | Meetily/Hyprnote | По ограничению спецификации: только Web |
| WhisperX/Parakeet как движок | REFERENCE | Scriberr | Our ASR — faster-whisper (local) + A30 relay; Parakeet — кандидат на квалификацию позже |
| «Dreaming»-консолидация памяти | REFERENCE | Omi `dream_sweep.py` | Фоновая LLM-агрегация сырых наблюдений — после стабилизации базового контура |

## Лицензионные оговорки

- Все шесть референсов — MIT; при копировании существенных фрагментов сохранить NOTICE/copyright.
- Omi: MIT покрывает код репо; облачные планы и `pretrained_models/` — отдельно.
- Meetily: Community Edition — MIT «навсегда»; PRO — коммерческая надстройка, не в репо; whisper.cpp — форк `d682e15` (пинить).
- Hyprnote: активное развитие ушло в закрытый char — не опираться на устойчивость API.
- Scriberr: соло-мейнтейнер, паузы; паттерны стабильны.
- assistant-ui/hermes: очень активные; при адаптации пинить коммит (снимок выше).
- Copyleft нигде нет; зависимости референсов (LangChain, Radix, Tiptap и т.п.) не тащим — берём только паттерны.

## Вывод для реализации

1. Backend: SSE per-recording (envelope §27), webhooks с HMAC, peaks для плеера, agent runtime с approval-gate — паттерны есть во всех трёх «серверных» референсах.
2. Frontend: parts-статусы и external-store-контракт assistant-ui — образец для чата; word-level/CRM Hyprnote — резерв; live-состояния Meetily — единый recording-state (делаем так: один global-модуль записи).
3. Не тащим: ни одного нового heavy-фронт-фреймворка; Tailwind уже в devDependencies (используем минимально, базовые стили — токены).
