# Iteration 002 — Baseline-аудит (2026-11-28)

Снимок фактического состояния репозитория OpenLife до изменений Iteration 002. Всё подтверждено командами; артефакты в `.local/companion/iter002-*`.

## 1. Git

- `main` = `c46c34b` («Initial commit»), единственный отслеживаемый файл — `LICENSE` (Apache-2.0).
- Весь текущий код (backend `openlife/`, web `web/`, `migrations/`, `docs/`, `scripts/`, `tests/`, compose, lockfile) — **untracked**: работа не закоммичена (состояние с 2026-11-26, не менялось в ходе аудита).
- Репозиторий НЕШТАТ не затронут; `LICENSE` не менялся.

## 2. Проверки (перезапуск)

| Проверка | Результат |
| --- | --- |
| `uv run --locked ruff check .` | All checks passed |
| `uv run --locked pytest -m 'not integration and not real_ai'` | **28 passed**, 19 deselected, 6.4 с |
| Compose-старт (3 файла: `compose.yaml` + `intelligence` + `whisper-gpu`) | `up -d --wait` → **все 8 контейнеров Up/healthy** (web, api, db, redis, s3, worker, llm, scheduler); `curl :8080/readyz` → `{"status":"ready"}` |
| Alembic | `alembic_version` = **`0005`** (0001 foundation → 0005 recording reuse) |
| E2E (Playwright, `OPENLIFE_E2E_URL=:8080`) | 3/3 (auth-gate → регистрация → протокол → DOCX → повторная загрузка) — до аудита, на том же стеке |

Стек был найден остановленным (exit 255, ~41 мин) — поднят штатной командой; лог: `.local/companion/iter002-baseline-up.log`.

## 3. Карта кода

**Backend** (`openlife/`, 30 модулей, 3844 строки, Python 3.12, FastAPI + Dramatiq + SQLAlchemy 2 + pgvector):

| Область | Модули |
| --- | --- |
| HTTP v1 | `api.py` (auth, privacy/consent/retention, recordings + `Prefer: return-existing`, transcript, timeline, memories, tasks, search, answers), `schemas.py`, `auth.py` |
| HTTP v2 | `api_v2.py` (asr config/consent, conversations + speaker rename, memory V2 + revisions, search, chat JSON/SSE + consent, avatar contract), `api_activity.py` (receipt/cancel/retry) |
| Ingestion | `ingestion.py`, `storage.py` (S3), `audio.py` (FFmpeg-normalize, лимиты 320 МиБ/65 мин) |
| Работа | `scheduler.py`, `worker.py`, `pipeline.py` (claim → normalize → ASR → diarization → segments → insights → memories → tasks → entities, savepoint + retries, checkpoints) |
| Модели | `models_gateway.py` (ASR local faster-whisper / remote GPU; embeddings; vectors), `remote_asr.py` (TailnetWhisper + consent scope), `models_v2.py` (Insight, Speaker, SpeakerTurn, ChatConsent, RemoteASRConsent) |
| Разум | `chat.py` (grounded/insufficient/unavailable, llm/extractive, claims+source, injection-guard system prompt, SSE), `llm.py` (local llama.cpp / external compatible, deadlines, retries), `models.py` (Memory, Task, Entity, Event, Transcript…), `extract.py` (задачи/сущности), `intelligence.py` (insights/fingerprint), `memory_v2.py` (FTS+pgvector hybrid, injection, terms), `diarization.py` (Sherpa ONNX + TitaNet-S), `reindex.py` |
| Приватность | `privacy.py` (consent, retention, cascading delete, object deletion log), `mcp.py` (JSON-RPC/Streamable HTTP, scopes, opaque tokens) |
| Прочее | `activity.py` (durable phase observations, events limit 16), `avatar.py` (7 states contract), `technical.py`, `config.py`, `db.py` |

**API-поверхность** (фактическая, с кода):
- `/api/v1`: POST auth/register,login,logout; GET settings/privacy; PUT settings/consent,retention; POST recordings (octet-stream, Idempotency-Key, `Prefer: return-existing`), GET recordings/limits, GET recordings, GET/DELETE recordings/{id}, GET recordings/{id}/transcript; GET timeline; GET memories, PATCH/DELETE memories/{id}; GET tasks, PATCH tasks/{id}; POST search, answers.
- `/api/v2`: GET/PUT asr/config,asr/consent; GET conversations/{record_id}, PATCH conversations/{id}/speakers/{label}; GET memory, GET/PATCH/DELETE memory/{insight_id} (+/revisions); POST search; GET/PUT chat/config,chat/consent; POST chat (JSON/SSE); GET avatar/contract.
- `/api/v2/activity`: POST receipt; GET {recording_id}; POST cancel, retry.

**Web** (`web/`, 7 файлов, 920 строк): React 19.1 + Vite 7 + Tailwind 4 + TS 5.9 (без TanStack Query/Motion — plain fetch + polling; Playwright 1.65 e2e). `main.tsx`, `app.tsx` (sidebar shell, 5 секций: Главная/Диалоги/Память/Задачи/Настройки + AuthCard-gate до регистрации), `api.ts`, `activity.ts`, `minutes.tsx` (протокол/DOCX), `icons.tsx`, `styles.css`. Nginx-шлюз :8080 (SPA + /api proxy + `client_max_body_size 320m`).

**Миграции:** 0001 foundation, 0002 intelligence, 0003 remote ASR consent, 0004 recording activity, 0005 recording reuse.

**Тесты:** `tests/` (unit, integration, phase002, large-recording, media, recording-activity, real_ai; `tests/evaluation/corpus.json` — фиксированный RU/EN smoke-корпус), `web/e2e/upload.spec.ts` (3 теста).

**Compose:** `compose.yaml` (ядро), `compose.intelligence.yaml` (llama.cpp), `compose.whisper-gpu.yaml` (remote GPU ASR на `m4-ai-d-gpu01`), `compose.test.yaml` (интеграционный контур). GPU-ASR — отдельное согласие пользователя.

## 4. Фактические результаты (из docs/phase-001.md, phase-002.md, подтверждено выше)

- Phase 001: foundation PASS (локально, CPU): 13 pytest + 1 Playwright, ruff/lock/audit/gitleaks.
- Phase 002: квалификационная сборка **без общего PASS**: Whisper `small` RU WER 38.46% (порог ≤35% не пройден), F1 задач 0.667 (<0.75); GPU Whisper Turbo прошёл WER; DER (Sherpa TitaNet-S) 2.99%/3.85%; LLM tiny/small p95 ~2.1 с; RAM пик 947 МиБ.

## 5. Новые находки аудита

1. **Баг PyAV/faster-whisper (критично для локального ASR):** faster-whisper 1.2.1 требует `av>=11` (без верхнего предела), в `uv.lock` зафиксирован **av 19.0.2**, где `av.open(metadata_errors=…)` удалён → `faster_whisper.audio.decode_audio` падает `TypeError` на любом файле. Проверено в живом venv. Локальный ASR-путь worker'а в текущем lockfile **не работоспособен**; маскируется remote GPU-ASR и unit-тестами без реального декода. Фикс: пин `av<19` (или upstream-фикс) + регрессионный тест декода.
2. **Целевая модель CPU-ASR определена замером:** faster-whisper **large-v3-turbo int8** на 12 CPU: RTF ≈ 0.44–0.65 (warm), RU WER **23.08%** / CER 5.52% на корпусе Phase 002 (у `small` было 38.46%/16.55%), EN 0%. Cold-первый-вызов 1213 с — единичный артефакт нагрузки при старте docker-стека (повтор: 8.2 с). 30-мин запись ≈ 15–20 мин CPU.
3. **Silero VAD v6 уже в стеке** (bundled `silero_vad_v6.onnx` в faster-whisper, `vad_filter=True` по умолчанию). ONNX-модель v6 требует ввод **576 сэмплов = 64 контекст + 512 окно** с переносом `state [2,1,128]` (проверено: без контекста вероятности ~0.03). ONNX-direct через onnxruntime: RTF 0.002–0.003, без torch. pip silero-vad 6.3 тянет torch 2.15 (5.4 ГБ) — в основной образ не брать.
4. Стек падает по exit 255 при прерывании/остановке хоста (2 случая за сессию) — штатное восстановление одной командой; в backlog — проверка `restart:` политик.
5. Frontend без TanStack Query: для 12 экранов MVP из спецификации — решение в frontend-архитектуре (08).

## 6. Состояние окружения

- Рабочий проект `openlife` на `:8080` (healthy, alembic 0005); GPU-ASR `100.66.171.116:8091` доступен по Tailscale (отдельное согласие пользователя).
- `openlife-companion-qa` остановлен, volumes сохранены.
- Исследовательские клоны: `/home/otto/project/research/openlife-iteration-002/` (9 репозиториев, ревизии зафиксированы в отчётах).
- Фикстуры: `.local/phase002/corpus/{ru,en}_meeting.wav`, `.local/fixtures/{jfk.flac,librispeech.wav}`, `.local/companion/protocol-264.wav` (264 МБ, sha256 `24ab10adb95…`).

## Статус

**BASELINE_VERIFIED** — git/код/тесты/стек/миграции зафиксированы с артефактами; найдены 2 существенных риска (PyAV-баг, RU-качество ASR), оба с путями решения в backlog.
