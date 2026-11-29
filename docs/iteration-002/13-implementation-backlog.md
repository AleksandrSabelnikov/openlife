# Iteration 002 — Implementation backlog (вход в Iteration 003)

Статус: черновик (part of ITERATION_002_PASS). Правила: задачи мелкие (1–3 дня), с зависимостями, приоритетом и **критерием приёмки**; Iteration 003 начинается только после ITERATION_002_PASS (15). Порядок — по волнам.

## Волна A — фундамент (без неё остальное не честно)

| # | Задача | Зависимости | Приоритет | Критерий приёмки |
| --- | --- | --- | --- | --- |
| A1 | **Фикс PyAV**: пин `av<19` в `uv.lock` + регрессионный тест `decode_audio` (реальный WAV, не mock) | — | P0 (баг, 01-§5) | `uv run --locked pytest tests/test_audio_decode.py` зелёный; ruff; lock-хэш зафиксирован |
| A2 | **Коммит-базис**: коммит текущего дерева (main), `LICENSE` без изменений, NOTICE.md (5) | — | P0 | `git status` чист; `git show main:LICENSE` = исходный |
| A3 | **Замеры Iteration 002 в отчёт**: приложить логи (whisper-turbo, silero, авр. cold-start) в 12-таблицы | — | P1 | таблицы 12 заполнены фактами, не оценками |
| A4 | **restart-политики**: `restart: unless-stopped`/healthchecks для стека (2 падения за сессию, 01-§5) | — | P1 | kill -9 хоста/докера → стек возвращается `up` без ручного `up` |

## Волна B — live-аудио (сценарии 2–3, NFR-2/6/7)

| # | Задача | Зависимости | Приоритет | Критерий приёмки |
| --- | --- | --- | --- | --- |
| B1 | Миграция 0006: `live_sessions` + activity-расширение (status в events, 09-§9) | A1,A2 | P0 | alembic up/down/check на чистой БД |
| B2 | WS-эндпоинт `/api/v2/live/session` (приём чанков, ack/gap, quota, 07-§3) | B1 | P0 | integration: 1000 чанков → ack 1000, gap-тест, dedupe-повтор no-op |
| B3 | Durable-очередь чанков (tmpfs 640 м → overflow, квота пользователя) | B2 | P0 | overflow-тест: 800 МБ сессии → обработка продолжается, квота режется |
| B4 | Silero VAD v6 ONNX-модуль в worker (576-вход, state; параметры meetily, AD-3) | A1 | P0 | unit: en_meeting → 4 сегмента (эталон 12); RTF ≤ 0.01 (замер 0.002) |
| B5 | Windowed partial-ASR (large-v3-turbo int8; anchor-пере-анкер, 2 с idle flush, AD-2) | B4 | P0 | live-корпус: p95 final ≤ 3 с (12); 0 потерянных окон |
| B6 | Session lifecycle: pause/resume, stop→batch, auto-stop 30 мин, reconnect (07) | B2–B5 | P0 | chaos: обрыв в 25/50/75% → 0 потерь (12); pause-гэп в timeline |
| B7 | Браузер: AudioWorklet-захват 20 мс, WS-клиент, WAL IndexedDB, индикатор | B2,B6 | P0 | e2e (mock-audio): запись→partial→final→карточка; WAL survives refresh |
| B8 | Экран `/live` (08): состояния, partial/final-рендер, pause/stop | B7 | P0 | e2e: 7 whitelist-состояний; unknown stage → «Обновление…» |
| B9 | 60-мин нагрузочный (экстраполяция 6×10 или полный прогон, честно пометить) | B6 | P1 | 12: RAM пик ≤4 ГиБ, потеря=0, обработка ≤20 мин |

## Волна C — память/итоги/задачи (сценарии 6, 8, 12)

| # | Задача | Зависимости | Приоритет | Критерий приёмки |
| --- | --- | --- | --- | --- |
| C1 | Finalization-стадия (AD-5): `conversation.finalize` Dramatiq-задача, идемпотент, «долг»-очередь | A1 | P0 | kill worker в finalization → задача догоняет; двойной запуск = 1 результат |
| C2 | Highlights: флаг на insights/сегментах + view «лучшие моменты» | C1 | P1 | e2e: пометить → виден в Памяти/Сегодня; экспорт включает |
| C3 | Daily summary (06-AD-6): таблица `daily_summaries`, scheduler 08:00 (UTC настраив.), локальная LLM + extractive fallback | C1 | P1 | 2 сценария: с LLM и без; источник только записи владельца; нет внешних данных |
| C4 | Экспорт MD/JSON (10-2.4) + `export_version:1` | A2 | P1 | e2e: MD≈DOCX-контент; JSON валиден схемой; owner-only |

## Волна D — экраны и чат (сценарии 10–11, 08)

| # | Задача | Зависимости | Приоритет | Критерий приёмки |
| --- | --- | --- | --- | --- |
| D1 | TanStack Query + react-router: 12 экранов (08-§2), навигация | A2 | P0 | e2e-smoke: навигация по 12 экранам без ошибок; кэш/invalidation |
| D2 | Карточка разговора (02-сценарий 4): таймлайн, участники, решения, задачи, хайлайты, экспорт, удаление | D1 | P0 | e2e: batch-запись → полный карточка; удаление → каскад (проверка journal) |
| D3 | assistant-ui timeboxed-прототип (08-§5): ChatModelAdapter → `/api/v2/chat`, claims через data-parts, size-limit delta | D1 | P1 | решение TAKE/REJECT: бандл delta ≤ +60 КБ gzip, claims-рендер, a11y; фолбэк — custom |
| D4 | `/agent-runs`: activity-события, cancel/retry (существующие эндпоинты) | D1 | P2 | e2e: стадии по whitelist; cancel → `cancelled` |
| D5 | `/integrations`, `/privacy` (10, 11) | D1 | P2 | e2e: создание webhook → тест-событие; MCP-токены (существующие) |

## Волна E — интеграции (10)

| # | Задача | Зависимости | Приоритет | Критерий приёмки |
| --- | --- | --- | --- | --- |
| E1 | Webhooks: endpoint CRUD, HMAC, delivery-retry, SSRF-защита (10-2.5) | C1 | P1 | e2e: 3 события доставлены; retry 5; loopback без флага отклонён; подпись проверяется |
| E2 | Telegram notify (10-2.2): bot, привязка chat_id, Dramatiq notify | A1 | P2 | e2e (test-bot): «запись готова» в chat; отключение → новые не уходят |
| E3 | Google Calendar (10-2.3, опц.) | A1 | P2 | OAuth-flow с test-аккаунтом; refresh-ротация; отключение; без callback-URL — неактивна честно |
| E4 | MCP: сверить инструменты с Omi-набором (14), read-only подтверждено | A2 | P2 | smoke-mcp (существующий) + новые инструменты; write-инструментов нет |

## Волна F — качество (12)

| # | Задача | Зависимости | Приоритет | Критерий приёмки |
| --- | --- | --- | --- | --- |
| F1 | `scripts/qualify-live.py`: partial-latency, reconnect-chaos, sequence-integrity | B6 | P0 | 12-таблицы live заполнены |
| F2 | Eстественный RU-корпус (при согласии оператора) + прогон WER/CER/DER | A3 | P1 (внешний ресурс) | 12: RU-строка «естественная речь» ≠ NOT VERIFIED |
| F3 | `docs/phase-003.md` (итог Iteration 003) с таблицами PASS/FAIL/NOT VERIFIED | B9,C*,F1 | P0 | по процедуре 12-§3 |
| F4 | CI-запуск (workflow есть; облачный прогон не подтверждён — статус-кво) | A2 | P2 | зелёный облачный run (или честная пометка) |

## Не в backlog (осознанные откладывания)

- Word-level timestamps (whisperX) — только если UI потребует (14, REFERENCE; runtime PARTIAL — зафиксировано).
- pyannote community-1 final-pass — при GPU-консенте + HF-токене (AD-4).
- Opus на проводе (live) — после PCM-стабилизации (07-§2).
- WASM-VAD в браузере — после серверного (AD-3).
- Десктоп/мобайл, мультитур-чат, TTS — за MVP.

## Статус

BACKLOG_READY: 27 задач, 6 волн, зависимости и критерии приёмки у каждой; P0-путь: A1–A4 → B1–B8 → C1 → D1–D2 → F1 → F3.
