# Iteration 002 — Архитектурные решения (эволюция модулей)

Формат: решение + обоснование. Базовая архитектура Phase 001/002 (модульный монолит, три точки входа, PG+pgvector+S3+Redis) **сохраняется** (см. [docs/architecture.md](../architecture.md)); ниже — как эволюционируют модули. Новые ADR: `docs/adr/0004-*` создаются при реализации каждой позиции (в backlog 13).

## AD-1. Модуль аудио: batch + streaming, один нормализатор

**Решение.** `openlife/audio.py` остаётся единой точкой нормализации (FFmpeg, allowlist форматов, лимиты 320 МиБ/65 мин). Добавляется подмодуль `openlife/live_audio.py`: приём чанков (PCM/Opus) от браузерного клиента, локальная очередь на диске (tmpfs с лимитом, как upload-контур), sequence-номерация, gap-detection, idempotent-повтор. Слияние: по stop/таймауту чанки склеиваются в файл и идут в существующий `pipeline.process` (batch-путь остаётся эталоном; live — его источник).

**Обоснование.** Не вводятся второй конвейер или новая БД (требование Iteration 002). Dual-path (полная запись + VAD-сегменты на ASR) из meetily: сервер сохраняет полный поток, а partial-транскрипцию считает по VAD-окнам. Omi-подход (эпохи провайдеров, replay-хвост) — как чертёж recovery (09).

## AD-2. Транскрипция: локальный large-v3-turbo как дефолт CPU, windowed partial

**Решение.** (1) Фикс PyAV: пин `av<19` в lock (баг 01). (2) Дефолтная CPU-модель — **faster-whisper large-v3-turbo int8** (замер: RU WER 23.08% vs 38.46% у small; RTF≈0.5). `small`/`tiny` остаются для smoke-тестов. (3) Streaming partial — **windowed-контур** (паттерн Omi `parakeet_window`): VAD (Silero v6 ONNX, 576-вход+state) выделяет окна речи; каждое окно → faster-whisper (beam_size=1) → partial (серый) при каждом расширении, final (закреплённый) по завершении окна (end-of-speech по VAD или anchor-пере-анкер); sentence-anchored: повторный прогон идёт от последнего закреплённого предложения; force-flush по 2 с idle. (4) Батч-путь (полный файл) — как сейчас, с `vad_filter=True`.

**Обоснование.** Настоящего streaming API у faster-whisper нет (проверено по коду) — windowed-повторные прогоны дают partial без vendor-зависимостей и укладываются в CPU-бюджет (окно ~5–15 с → 2.5–8 с инференса; p95 NFR-2 ≤3 с после конца фразы — проверяемо замером в 12). GPU-ASR остаётся опцией с отдельным согласием (схема Phase 002 не меняется).

## AD-3. VAD: Silero v6 ONNX в worker-контуре

**Решение.** VAD-сервис внутри worker-процесса: onnxruntime-сессия (singleton, thread-safe), контракт 512-окна + 64 контекста + state [2,1,128] (подтверждён замером; pip silero-vad с torch **не** в основной образ). Параметры старта (опыт meetily): threshold 0.5, min_speech 250 мс, min_silence 100 мс, pre/post pad 300/400 мс, redemption live 500 мс / batch 2000 мс. В браузере VAD **не** считается (MVP): чанки идут на сервер, partial-границы рисует сервер.

**Обоснование.** onnxruntime уже в стеке (faster-whisper); +2.2 МБ модели; RTF 0.002 — VAD не является узким местом. Браузерный WASM-VAD — кандидат на позже (меньше трафика), не MVP.

## AD-4. Диаризация: статус-кво + опциональный final-pass

**Решение.** Sherpa ONNX (segmentation-3.0 + TitaNet-S) остаётся единственным диаризатором MVP. Для длинных записей (>30 мин) — **final pass**: после batch-обработки по полному файлу (текущее поведение) — без новых моделей. Kандидат на будущее (не MVP): pyannote community-1 (gated) при GPU-консенте и токене оператора — отдельный ADR.

**Обоснование.** DER 2.99/3.85% на корпусе Phase 002 уже достигнут; torch в образ не входит (RAM ≤4 ГиБ).

## AD-5. Конверсации: finalization как идиотные Dramatiq-задачи

**Решение.** Введение явной **finalization-стадии** (паттерн Omi): после готовности транскрипта — отдельная очередь задач `conversation.finalize` (сумма/итоги/задачи/хайлайты/daily-вклад) с checkpoint'ами, retry, идемпотентностью (по recording_id+stage). Стадии activity расширяются (09): `queued → transcribing → diarizing → extracting → finalizing → ready|failed`. «Summary guarantee» (Omi): если finalization упала, задача встала в очередь «долга» и догоняет; пользователь видит честную стадию.

**Обоснование.** Сейчас `pipeline.derive` делает всё в одном транзакционном прогоне (3844 строки монолита — это ок, но стадии смешаны). Разделение стад даёт честные состояния UI (NFR «frontend не выдумывает стадии») и дешёвый retry по части.

## AD-6. Память и интеллект: без новых хранилищ

**Решение.** PG+pgvector остаётся единственным хранилищем памяти. Добавляется **daily summary** как материализованный артефакт (таблица `daily_summaries`: user_id, date, payload jsonb, source recording ids) — строится локальной LLM (extractive fallback без LLM), не отправляется внешнему провайдеру без отдельного согласия (схема chat-consent). **Highlights** — флагом на insights/сегментах (`highlighted bool`) + view «лучшие моменты».

**Обоснование.** Без Pinecone/Neo4j (матрица 04). Daily summary — сценарий 12; extractive-вариант гарантирует работу без LLM.

## AD-7. Задачи: статус-кво + экспорт

**Решение.** Задачи V1 (`suggested|accepted|done|dismissed`) не меняются; добавляется включение в экспорт (MD/JSON, сценарий 13). Интеграции (Todoist и пр.) — за MVP (контракты — 10).

## AD-8. События: версия контракта, stable IDs, sequence-scopes

**Решение.** Event-контракт (полный — 09): единый формат события `{schema_version, event_id, scope, sequence, kind, payload, at}`; scope = `recording:{id}` или `live:{session_id}`; sequence — монотонный внутри scope; dedupe по (scope, sequence); user isolation — только события владельца; состояния confirmed/partial/error/retry фиксированы перечислением; **frontend рендерит только задекларированные стадии** (whitelist из контракта), неизвестные события игнорируются с логом.

**Обоснование.** Существующий `activity.py` (events limit 16) — базa; расширение, а не замена (миграция 0006+).

## AD-9. Приватность: расширяем без изменения ядра

**Решение.** Ядро (consent, retention, cascading delete, object-deletion log) не меняется. Добавления: (1) отдельное согласие на **live-захват** (явный opt-in по сценарию 2); (2) consent-связка GPU-ASR уже есть (0003) — сохраняется; (3) запись «участники» в карточке (подсказка о согласии участников); (4) prompt-injection защита чата — статус-кво (ADR 003: sources — data, не инструкции).

## AD-10. Интеграции: контракты без новых сервисов

**Решение.** Все интеграции — контракты поверх существующих модулей (подробно — 10): OpenAI-compatible (есть), Telegram (notify-only, наружу), Google Calendar (read meetings → context, опционально), Markdown/JSON export, Webhooks (исходящие, секрет подписи), MCP read-only (есть), n8n/Hermes — через REST/MCP (НЕШТАТ — возможная будущая интеграция, не зависимость).

## AD-11. Фронтенд: React+Vite+Tailwind, TanStack Query, assistant-ui опционально

**Решение.** Стек закреплён (React 19, Vite, Tailwind 4). Для 12 экранов — добавляется **TanStack Query** (кэш/перегрузки/отзывчивость списков) и **router** (экраны спецификации); **Motion** — только если появится осознанная анимационная потребность (не MVP-обещание). assistant-ui — timeboxed-прототип для AI Chat (AD в 13), фолбэк — текущий custom-чат. Детали — 08.

## AD-12. Развёртывание: без новых контейнеров в MVP

**Решение.** Новые процессы: (1) `live-gateway` — опционально: WebSocket-приём можно вести в api-контейнере (FastAPI WS) — **стартуем в api**, отдельный контейнер — только при нагрузочных данных; (2) worker остаётся единственным исполнителем тяжёлых задач (ASR/VAD/диаризация/finalization) — очередь Dramatiq. Новые БД/сервисы — только по доказанной необходимости (требование).

## Статус

ARCHITECTURE_DECISIONS_READY: эволюция всех 10 модулей описана решениями с обоснованием; ADR создаются при реализации (backlog 13).
