# Iteration 002 — Подключение модельных сервисов GPU-серверов (gpu1 + H100)

Статус: работа по явному требованию владельца (2026-11-29): «всё подключи на сервере gpu1», затем «LLM тоже подключи к серверу». Первая реализационная правка после acceptance — документ фиксирует изменения, согласия, верификацию и откат.

## 1. Что подключено

| Сервис | Узел/порт | Модель | Использование в OpenLife |
| --- | --- | --- | --- |
| `a30-whisper` | m4-ai-d-gpu01 `100.66.171.116:8091` | large-v3-turbo (OpenAI-compat `/v1/transcriptions`) | GPU-ASR (opt-in, отдельное согласие) — существующий путь `remote_asr.py` |
| `a30-embedding` | `100.66.171.116:8004` | **Qwen3-Embedding-4B** (vLLM, **2560 мер, без Matryoshka**) | основной embedding-провайдер (`OPENLIFE_EMBEDDING_PROVIDER=compatible`) |
| `a30-reranker` | `100.66.171.116:8005` | **Qwen3-Reranker-4B** (vLLM, `/rerank`) | пересортировка результатов гибридного поиска |
| vLLM relay | **m4-a1-d-gpu02 (H100)** `100.71.121.36:8000` | **Qwen3.8-27B-Uncensored-FP8** (Huihui, активный профиль, ctx 262k), штатный relay `vllm-vpn-api.py` | **LLM**: генеративные ответы чата (`OPENLIFE_LLM_MODE=external`) |

Диаризация — локальная ONNX (на GPU-серверах её нет). Локальный llama.cpp (qwen2.5-1.5b) остался в стеке как rollback-профиль, в external-режиме не используется.

Факты о сервисах (проверено curl 2026-11-29):
- `:8004/v1/embeddings` — `dimensions`-параметр **отклоняется** (400 «does not support Matryoshka») → только 2560.
- `:8005/rerank` — Jina-формат: `{"model","query","documents"}` → `results[{index,relevance_score}]`, отсортировано по убыванию.
- H100 `:8000` — штатный защищённый relay `vllm-vpn-api.py` (не голый vLLM-контейнер: его порт не опубликован на хост). `/v1/models` → `Qwen3.8-27B-Uncensored-FP8` (root `munekazu/Huihui-Qwen3.8-27B-abliterated-FP8`, ctx 262144). Это **активный** профиль H100; при переключении профиля (официальная Qwen) меняется модель → меняется consent-scope (механика статус-кво).
- Авторизации на tailnet нет (как у a30-whisper) — доступ только из tailnet, URL-политика `endpoint()` (pin-IP, без redirects).

## 2. Кодовые изменения (минимальные)

| Файл | Изменение |
| --- | --- |
| `openlife/config.py` | новые поля: `embedding_dim` (384→оператор ставит 2560), `rerank_url`; валидаторы |
| `openlife/llm.py` | `endpoint()`: `http` разрешён только для tailnet-адресов (100.64.0.0/10), зеркало политики remote-ASR; DNS-pin сохраняется |
| `openlife/models_gateway.py` | `vectors()` — размер из `settings().embedding_dim`; `Compatible._post(base=…)`; `rerank()` использует `rerank_url`; фабрика `reranking_provider()` |
| `openlife/models.py` | `Memory.embedding` — `Vector(settings().embedding_dim)`, nullable (старые строки без вектора) |
| `migrations/versions/0006_embedding_2560.py` | колонка `memories.embedding` → `vector(2560)` (старые 384-вектора удалены — чужое модельное пространство; поиск по ним остаётся лексическим, `embedding_model` хранит provenance) |
| `openlife/memory_v2.py` | `hybrid()` (v2 `/search`): после fusion-ранжирования — rerank суммарий через A30; fail-open (ошибка rerank → fusion-порядок + warning-лог) |
| `openlife/chat.py` | `external_scope()` — consent-scope от фактического LLM-endpoint (`llm_url`), не от embedding-URL |
| `openlife/llm.py` | `completions()` — external-база: `llm_url or compatible_url` |
| `compose.intelligence.yaml` | `OPENLIFE_LLM_MODE`/`OPENLIFE_LLM_MODEL` параметризованы из `.env` (дефолт — local, как было) |
| `Dockerfile` | uv-стадия: ghcr.io временно отказывает в анонимных pull (проверено на чужих публичных образах) → pinned-бинарь uv 0.11.5 из GitHub release (тот же пин) |
| `.env` | ASR-URL (8091), embedding (8004, 2560), rerank (8005), **LLM: `OPENLIFE_LLM_MODE=external`, `OPENLIFE_LLM_URL=http://100.71.121.36:8000/v1`, `OPENLIFE_LLM_MODEL=Qwen3.8-27B-Uncensored-FP8`** |

ruff ✓, pytest 28 passed / 19 skipped (до и после).

## 3. Согласия (data-контракт)

Смена embedding-провайдера меняет privacy-policy version (scope = `sha256(url|model)[:16]`):
- **Новый policy version:** `001-external-90be092f8be980ba` — обработка требует повторного принятия политики (статус-кво механика).
- **GPU-ASR scope:** `a882f31ba6bcdd401a6d89f914b383fcbb319c4ddcc770c40cb1307aa8c62291` (`remote-asr-1|…8091/v1/transcriptions|large-v3-turbo`).
- **Chat/LLM scope (H100):** `0e2e7b04d25dcd1160ef3c48be1918e64ba88127ba0cd555675ded34e15c23a9` (`002|http://100.71.121.36:8000/v1|Qwen3.8-27B-Uncensored-FP8`) — выдан всем пользователям (operator DB-update); новые — через штатный UI.
- Существующим пользователям согласия выданы оператором (DB-update) по явном требованию владельца; новые пользователи принимают через UI (privacy + «ASR на GPU» в настройках), как спроектировано.

## 4. Верификация (выполнено 2026-11-29)

- [x] Миграция 0006 применена (`alembic_version=0006`), `memories.embedding` = **vector(2560)**.
- [x] Новый пользователь → upload `en_meeting.wav` (30 с) → `ready` за **7.2 с**; `transcripts.provider = **tailnet-whisper:large-v3-turbo**` (A30); транскрипт = эталону пословно, **WER 0%**.
- [x] 4 памяти: `embedding_model = compatible:Qwen/Qwen3-Embedding-4B`, `vector_dims = **2560**`.
- [x] `POST /api/v2/search` (hybrid) — 4 релевантных результата; rerank-путь подтверждён прямым вызовом `reranking_provider()` из api-контейнера: A30-Reranker-4B вернул `[1, 2, 0]` (релевантный «проект» — первым, нерелевантный «погода» — последним).
- [x] e2e smoke **3/3** (12.8 с); стек healthy, `readyz=ready` (лог `.local/companion/iter002-gpu1-wire-up.log`, `up_exit=0`).
- [x] **LLM (H100):** новый пользователь → upload `ready` за 9.2 с (снова A30-ASR) → `POST /api/v2/chat` за **1.5 с**: `kind=grounded, mode=llm`, 2 claims (цитаты, проверенные API по сегментам), `usage: 252/73/325 токенов` (usage приходит только от провайдера — локальный fallback его не выдаёт). Контрольный вопрос без источника → `kind=insufficient` (корректный отказ, без галлюцинаций). Путь: external-режим использует `OPENLIFE_LLM_URL` (проверено в env api-контейнера); локальный llama.cpp в external-режиме не задействован.
- [x] Регрессия после LLM-правок: e2e **3/3** (7.5 с), все 2560-вектора на месте (`min=max(vector_dims)=2560`), A30-поиск работает.
- Согласия: 99 пользователей — policy `001-external-90be092f8be980ba` + ASR-scope + chat-scope (operator DB-update); новые пользователи — через штатный API-флоу (privacy + asr/consent + chat/consent).

## 5. Откат

1. **LLM:** убрать из `.env` строки `OPENLIFE_LLM_MODE/LLM_URL/LLM_MODEL` → дефолт overlay вернёт local llama.cpp; chat-scope сменится — потребует повторного consent (статус-кво).
2. **A30:** убрать строки ASR/embedding/rerank из `.env` → `embedding_provider=local` (384).
3. `alembic downgrade 0005` (колонка вернётся 384, старые векторы уже не восстановимы — новые записи переэмбедятся local-моделью).
4. `up -d --build`. Согласия: policy version вернётся к `001-local`, потребует повторного принятия (статус-кво).

## Статус

WIRING_VERIFIED: ASR+embedding+rerank → gpu1 (A30) и LLM → H100 подключены кодом, конфигурацией и согласиями; end-to-end доказано (tailnet-whisper provider, WER 0%, 2560-вектора, rerank-порядок, grounded-ответ H100-27B с claims и usage, e2e 3/3).
