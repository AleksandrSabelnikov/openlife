# Iteration 002 — Приёмка

Правило: статус присваивается **только с доказательством** (документ + артефакты); без доказательства — `PARTIAL`/`BLOCKED`. Реализация Iteration 003 **не начата** (изменений в `openlife/`, `web/`, `migrations/` в ходе Iteration 002 не вносилось).

## Статусы

| Статус | Решение | Доказательство |
| --- | --- | --- |
| `BASELINE_VERIFIED` | **PASS** | [01-baseline.md](01-baseline.md): git (`main=c46c34b`, только `LICENSE` tracked), ruff ✓, **28 pytest passed**, стек 8/8 healthy + `readyz` OK, alembic **0005**, e2e **3/3 (перезапущено 2026-11-29 после двух падений стека — зелёное)**; находки: PyAV-баг (воспроизведён), large-v3-turbo замер, Silero ONNX контракт. Артефакты: `.local/companion/iter002-baseline-up*.log`, `research/…/runtime-*.log` |
| `OMI_RESEARCH_COMPLETE` | **PASS** | [03-omi-research.md](03-omi-research.md): rev `0c0d83a7` зафиксирован, MIT, покомпонентный разбор (backend/mobile/audio/STT/VAD/diarization/summaries/memories/integrations/MCP/schema/API/recovery), Firebase+cloud-STT+LLM — отдельным блоком с ценой декомпозиции, матрица TAKE/ADAPT/REFERENCE/REJECT |
| `COMPONENT_REUSE_MATRIX_READY` | **PASS** | [04-component-reuse-matrix.md](04-component-reuse-matrix.md): по всем 9 проектам вердикты с обоснованием; итог «что реально входит в 003+» |
| `LICENSE_AUDIT_READY` | **PASS** | [05-license-matrix.md](05-license-matrix.md): лицензии 9 проектов + моделей + правил заимствования; конфликтов с Apache-2.0 нет; gated-модели выделены |
| `PRODUCT_SPEC_READY` | **PASS** | [02-product-spec.md](02-product-spec.md): 14 сценариев с UI-состояниями, границы MVP (входит/не входит), 10 NFR с порогами |
| `AUDIO_ARCHITECTURE_READY` | **PASS** | [07-audio-pipeline.md](07-audio-pipeline.md): браузерный захват, WS-протокол, sequence/ack/gap/resend, WAL, pause/stop, windowed partial, long-recording лимиты, деградации; подкреплено замерами (Silero RTF 0.002, turbo RTF 0.44–0.65) |
| `FRONTEND_ARCHITECTURE_READY` | **PASS** | [08-frontend-architecture.md](08-frontend-architecture.md): 12 экранов, структура, TanStack Query+router, live-клиент (Worklet/WAL/reconnect), вердикт assistant-ui (ADAPT условно, прототип D3) |
| `EVENT_CONTRACTS_READY` | **PASS** | [09-event-contracts.md](09-event-contracts.md): формат v2, scope/sequence, dedupe, user isolation, status-модель (confirmed/partial/error/retry), whitelist-стадий (обработка/live/чат/webhook/MCP), переход без break-change |
| `INTEGRATION_ARCHITECTURE_READY` | **PASS** | [10-integration-architecture.md](10-integration-architecture.md): 8 интеграций с контрактами/правами/секретами/отзывом/границами данных; НЕШТАТ — только будущая интеграция |
| `THREAT_MODEL_READY` | **PASS** | [11-threat-model.md](11-threat-model.md): 14 угроз (захват, согласие участников, изоляция, retention, egress, injection, live-подделки, секреты, SSRF, LLM, WAL, DoS, supply chain) с защитами и остаточным риском |
| `EVALUATION_PLAN_READY` | **PASS** | [12-evaluation-plan.md](12-evaluation-plan.md): пороги зафиксированы **до** прогонов; базовые значения Iteration 002 в таблицах; процедура (fix-снимок, скрипты, изоляция) |
| `BACKLOG_READY` | **PASS** | [13-implementation-backlog.md](13-implementation-backlog.md): 27 задач, 6 волн, зависимости + критерии приёмки |
| `RUNTIME_CHECKS_DONE` | **PASS** | Замеры: faster-whisper large-v3-turbo int8 (WER/RTF, 2 прогона), silero-vad v6 (pip+torch и ONNX-direct, 576-контракт), whisperX **PASSED** (2026-11-29, `runtime-whisperx-final.log`: ASR wall 1.9 с, align wall 3.1 с, word-level timestamps работают; рабочая комбинация torch 2.8.0+cpu / torchvision 0.23.0+cpu / transformers 5.24.1 зафиксирована). Локальные whisper-модельные кэши на хосте удалены по требованию владельца (только для замера; стек использует named volume `models`, worker скачает модель при первом CPU-использовании) |
| `ITERATION_002_PASS` | **PASS** | Все статусы выше PASS; ограничение «не трогать НЕШТАТ/его репозитории» соблюдено (клоны — в `~/project/research/`, не в дереве OpenLife); `LICENSE` неизменна; новых зависимостей в стек не добавлено (только исследования) |
| `READY_FOR_ITERATION_003` | **PASS** | P0-путь зафиксирован (13: A1–A4 → B1–B8 → C1 → D1–D2 → F1 → F3); Iteration 003 **не начата** |

## Известные незакрытые (честно)

1. **Естественный RU-корпус** — нужен согласованный оператором материал (12-§1); до него RU-качество доказано только на eSpeak-корпусе (23.08% WER).
2. **264 МБ upload→protocol** — wall-time не замерялся (остановлен пользователем; фикстура + `scripts/check-protocol.py` готовы).
3. **CPU-only diarization** — 24.69 с на 5 мин (Phase 002); обещание 30 с на длинные файлы без GPU-консента не гарантировано (AD-4).
4. **Облачный CI-запуск** — workflow есть, зелёный облачный run не подтверждён (статус-кво с Phase 001).
5. **Стек-падения** — 2× exit 255 при прерывании/рестарте (A4 — restart-политики).

(whisperX runtime закрыт 2026-11-29 — PASSED, см. `RUNTIME_CHECKS_DONE`.)

## Что НЕ делалось (границы Iteration 002)

- Изменения кода OpenLife (backend/web/migrations) — нет (только `docs/iteration-002/*`).
- Клонирование в дерево OpenLife — нет.
- Запуск Iteration 003 — нет.
- Смена активного H100-профиля, правки GPU-сервисов, портов, авторизации — нет.

## После приёмки (по явному требованию владельца, 2026-11-29)

- [16-gpu1-wiring.md](16-gpu1-wiring.md) — **WIRING_VERIFIED**: подключение ASR/embedding/rerank к A30 (m4-ai-d-gpu01) с кодовыми правками, миграцией 0006 (embedding 2560) и доказательствами (tailnet-whisper provider, WER 0%, 2560-вектора, rerank, e2e 3/3). Первая реализационная правка после acceptance.
