# Iteration 002 — Исследование остальных проектов (сводка)

Полные отчёты (с путями к файлам, ревизиями, деталями) — в `/home/otto/project/research/openlife-iteration-002/`: `RESEARCH-MEETILY.md`, `RESEARCH-HYPNOTE.md`, `RESEARCH-SCRIBERR.md`, `RESEARCH-ASR-LIBS.md`, `RESEARCH-ASSISTANT-UI.md`. Omi — отдельно, [03](03-omi-research.md).

## meetily (rev `2166bc6f`, MIT)

**Десктоп**: Tauri (Rust) + Next.js; `backend/` — legacy FastAPI (unsupported). Rust-аудио: mic+system capture, mixing, ресемпл 48→16 кГц, **dual-path** (полная запись + VAD-сегменты на ASR), shutdown drain+flush. **VAD**: silero-rs, чанки 30 мс, thresholds 0.50/0.35, **redemption 500 мс (live) / 2000 мс (batch)**, pre/post pad 300/400 мс, min-speech 250 мс. ASR: whisper-rs 0.13.2 (partial-результаты), Parakeet ONNX (без partial); `TranscriptionProvider`-трейт с `is_partial`. Итоги: Ollama/CustomOpenAI, templates, idempotent `summary_processes`. SQLite локально.
**Заимствуем:** VAD-параметры (TAKE-значения), dual-path принцип (REFERENCE), `is_partial` в контракте (уже у нас), idempotent-процессы итогов (REFERENCE).

## hyprnote (rev `58040f6d`, MIT)

Коммерческий AI-ноутбук: Tauri-десктоп + веб (TanStack Start) + ~150 Rust-крестов. Сигнальный chain: aec/agc/denoise/resampler/chunking/segmentation (Rust). STT: **local-stt-server** — axum на 127.0.0.1:**0** (эфемерный порт), lifecycle-события `starting/ready{base_url}/stopping/stopped/error`, один `/v1/listen` в трёх транспортах (WS/batch/SSE); whisper.cpp-ggml + OpenWhisper + Soniox. Диаризация: **pyannote ONNX локально** (segmentation+embedding, coreml/directml). Данные: TinyBase (реактивный TS-стор) + Supabase/S3 cloudsync; session — корневое сущность. MCP-сервер в приложении; integrations через Nango (Google/Apple/Slack/Linear/…); OTEL.
**Заимствуем:** контракт локального ASR-сервиса (loopback+events, ADAPT), аудио-чанки+sync (REFERENCE), VAD-masking-терминология (REFERENCE).

## Scriberr (rev `a353078f`, MIT)

Оффлайн-транскрипция для self-hosters: Go 1.24 + GORM/**SQLite** + React (Vite), один Docker (CPU/CUDA). Запись в браузере: WaveSurfer + RecordPlugin (MediaRecorder, timeslice 1000 мс) → **Blob → batch** (стриминга нет). Транскрипция — **plugin-реестр моделей**: self-describing адаптеры (WhisperX через CLI в uv-окружении, Parakeet, Canary, Voxtral, OpenAI, PyAnnote, Sortformer) с capability-matching (языки, форматы, GPU, RAM, features: word_level/diarization/translation). Multitrack AUP + merge. LLM-итоги: Ollama + OpenAI, SummaryTemplates (`include_speaker_info`). **Webhooks** на завершение задач (payload job_id/status/transcript). Статус: соло-разработчик, «возобновляю разработку» (09-2026) — риск поддержки.
**Заимствуем:** webhook-паттерн (TAKE), capability-реестр моделей (REFERENCE), summary templates (REFERENCE), WaveSurfer-UX (fallback-режим, REFERENCE).

## faster-whisper / silero-vad / pyannote-audio / whisperX

Runtime-замеры (2026-11-28, CPU 12 потоков; полные данные — RESEARCH-ASR-LIBS.md):

- **faster-whisper 1.2.1 — TAKE.** large-v3-turbo int8: RU WER **23.08%** / CER 5.52% (у small было 38.46%/16.55% — порог не проходил), EN 0%, RTF **0.44–0.65** warm. Cold-первый-вызов: 1213 с (артефакт нагрузки, не воспроизводился; повтор 8.2 с). **Баг: несовместим с PyAV 19.0.2** (`metadata_errors`) — пин `av<19` (A1). VAD встроен (bundled `silero_vad_v6.onnx`, `vad_filter=True`).
- **silero-vad v6 ONNX — TAKE.** ONNX-direct (onnxruntime, без torch): **контракт 576-входа = 64 контекст + 512 окно + state [2,1,128]** (без контекста вероятности ~0.03!), RTF **0.002–0.003**; en_meeting → 4 сегмента = 4 реплики эталона. pip silero-vad 6.3 тянет torch 2.15 (5.4 ГБ) — в основной образ не брать.
- **pyannote-audio — REFERENCE.** MIT-код, **gated-модели** (community-1: HF-условия + токен), torch-стек. Будущий final-pass при GPU-консенте.
- **whisperX — REFERENCE, runtime PASSED (2026-11-29).** Install из репозитория (3.8.7rc1) — только `--no-cache-dir` (PyPI-зеркало окружения нестабильно: 2 hash-mismatch, 1 timeout — проблема окружения, не whisperX). Версионная матрица (пройдена экспериментально): **torch 2.8.0+cpu / torchvision 0.23.0+cpu / transformers 5.24.1** — рабочее сочетание (torch 2.15 ломает torchvision-операторы `nms`; в 3.8 API: `load_model` возвращает объект, `beam_size` и `return_char_align` убраны). Замер на `en_meeting.wav`: **ASR wall 1.9 с (small int8), align wall 3.1 с, word-level timestamps работают** («We» 0.03–0.15, «decided» 0.21–0.71, …). Лог: `runtime-whisperx-final.log`. Ценность: word-level timestamps (wav2vec2 alignment) — для будущего подсвечивания цитат, в MVP не входит.

## assistant-ui (rev `98c2aa08`, MIT, v0.15.38)

TS/React-библиотека AI-chat (YC, 60+ пакетов, 53 примера). **React ^18||^19** — совместимо (у нас 19.1). Интеграция: **`ChatModelAdapter`** (async-generator `run({messages, abortSignal})` → fetch → SSE → yield; пример 34 строки) или **ExternalStoreAdapter** (хост владеет messages/isRunning/onNew/onCancel; стриминг = мутация последнего сообщения). Stateless-модель (история — у хоста) — совпадает с нашим сервером без истории. Сообщения: части `text/reasoning/**source**(url/document)/image/file/**data**(custom JSON)/tool-call` — наш «claims + sources» ложится на `data`/`source`-части без форков. Компоненты — shadcn-набор (copy-паттерн, Tailwind-токены). **Риски:** v0.x churn (экспериментальные API), `assistant-cloud` в зависимостях, бандл-вес — замерить (критерий D3: delta ≤ +60 КБ gzip).
**Вердикт: ADAPT (условно)** — timeboxed-прототип D3, фолбэк — custom-чат (статус-кво).

## Общее наблюдение по рынку

Все зрелые live-продукты (Omi, hyprnote) сходятся к одному: **VAD-gate + windowed/оконный STT + durable-очередь чанков + recovery по нумерации + finalization как отдельные задачи**. Наши AD-1/2/3 и 07/09 воспроизводят этот рисунок на нашем стеке (Python/FastAPI/Dramatiq, PG+S3) без vendor-зависимостей — это и есть главная валидация архитектуры Iteration 002.

## Статус

OMI_RESEARCH_COMPLETE (03) + остальные 5 проектов: отчёты готовы, ревизии/лицензии зафиксированы, runtime-проверки выполнены для faster-whisper, silero-vad (оба пути), whisperX (PASSED, word-level timestamps подтверждены).
