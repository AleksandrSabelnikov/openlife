# Phase 002: AI Intelligence & Memory Qualification

Phase 002 добавляет локальную квалификационную сборку, но **не получает общий PASS**. Не изменены пороги из [протокола](phase-002-qualification-plan.md): Whisper `small` не достиг порога WER русского и F1 задач, а повтор с [GPU Whisper Turbo](#whisper-large-v3-turbo-на-gpu) прошёл порог WER, но не F1. Для внешней LLM не было разрешённого endpoint и ключа. Во время сравнительных прогонов Phase 001 работала на `:8080`, Phase 002 — отдельно на `:8082`. После тестов основной проект `openlife` обновлён на месте; рабочий адрес один — `:8080`.

## Whisper Large V3 Turbo на GPU

Опциональный профиль использует действующий сервис Whisper на `m4-ai-d-gpu01`, `http://100.66.171.116:8091/v1/transcriptions`. SSH под `asabelnikov` использовался только для обнаружения API; приложение работает по HTTP внутри Tailscale, без SSH-ключей. Удалённый сервис не менялся. Профиль включён в рабочем проекте на `:8080`; каждый пользователь выбирает **Настройки → Распознавание на GPU → Разрешить обработку на GPU** после базового согласия. Без отдельного согласия работает локальный Whisper. При включённом GPU и его недоступности обработчик повторяет задачу с ошибкой, не переключая провайдер незаметно. На удалённый сервис уходит только нормализованный WAV без исходного имени файла; политика хранения удалённого сервиса этим изменением не меняется и не проверена. Команды ниже предназначены для повторения исторического сравнения на двух временных стендах; рабочий запуск описан в [README](../README.md#запуск).

```bash
OPENLIFE_WEB_PORT=8082 docker compose -p openlife-p002 \
  -f compose.yaml -f compose.intelligence.yaml -f compose.whisper-gpu.yaml up -d --build --wait
uv run --locked python scripts/qualify-phase002.py --remote-asr \
  --llm-container openlife-p002-llm-1 --output .local/phase002/evaluation-turbo.json --gate
```

Скрипт требует, чтобы оба результата были помечены `tailnet-whisper:large-v3-turbo`, и снимает согласие для тестовых пользователей после прогона. На неизменённом RU/EN-корпусе WER русского снизился с 38,46% до **26,92%**, CER с 16,55% до **6,21%**; EN WER/CER остались 0%. Поиск и ответы сохранили полное покрытие в smoke (4/4 ответа, 6/6 привязок). F1 задач снизился с 0,667 до **0,50**, ниже 0,75; это единственный нарушенный порог `--gate` для Turbo. Артефакт `evaluation-turbo.json`, SHA-256 `52a3cd90ccd8a7899369d72f4182f4ace25f8433cf277bc2c344447408c1ca53`.

Дополнительные файлы: `openlife/remote_asr.py`, `compose.whisper-gpu.yaml`, `migrations/versions/0003_remote_asr_consent.py`. Отдельное согласие привязано к endpoint и модели; допускается только явно настроенный IP Tailscale и фиксированный путь транскрипции, без proxy, редиректов или URL из пользовательских запросов. Отзыв отключает последующую передачу, но не может вернуть аудио, уже принятое сервером.

После подключения: 33 проверки pytest, в том числе изоляция согласия и возврат к локальному ASR, миграция `0003 → 0002 → 0003`, сборка Web и проверка переключателя в Chromium. На момент сравнения `/readyz` работал на обоих тестовых стендах.

## Воспроизведение

Понадобятся Docker Compose, Python 3.12, FFmpeg и eSpeak NG 1.51 для синтетического корпуса. На чистом checkout `python3 scripts/configure.py` создаёт `.env`; если он уже есть — не перезаписывать. Загрузка весов LLM занимает около 1 ГБ, ASR `small` скачивает веса в том моделей при первом запуске.

```bash
bash scripts/fetch-phase002-models.sh
uv sync --locked --extra worker --extra intelligence
python3 scripts/prepare-phase002-audio.py
OPENLIFE_WEB_PORT=8082 docker compose -p openlife-p002 \
  -f compose.yaml -f compose.intelligence.yaml up -d --build --wait
uv run --locked python scripts/qualify-phase002.py \
  --baseline http://127.0.0.1:8080 --candidate http://127.0.0.1:8082 \
  --llm-container openlife-p002-llm-1 --gate
uv run --locked --with mcp==2.3.0 python scripts/smoke-mcp.py
OPENLIFE_PHASE002_URL=http://localhost:8082 uv run --locked pytest -q tests/test_phase002_live.py
OPENLIFE_E2E_URL=http://localhost:8082 OPENLIFE_PHASE002_URL=http://localhost:8082 npm --prefix web run smoke
```

`--gate` намеренно возвращает ненулевой код при нарушении порога и сохраняет все метрики. Для сравнения после остановки baseline распаковать зафиксированный `.local/phase002/phase001.tar` в отдельный каталог, создать там новый `.env` и запустить как отдельный Compose-проект на `:8080`. Архив — локальный артефакт, а не коммит. Phase 001 использует Whisper `tiny`, dense-only поиск и старый экстрактивный ответ. Переключатель `OPENLIFE_PHASE002_WHISPER_MODEL=tiny` позволяет измерить Phase 002 на том же ASR; исходный прогон с `tiny` сохранён.

Локальные журналы измерений (SHA-256): `evaluation-tiny.json` — `b9285b40da448dcdcf2c66b2e3ac63ba997140a52d8d6897c4f7021bb1e1e985`; `evaluation-small.json` — `9d42d24cf58ef45d1ace91e1de6a11d22262336561f7ffa131923b82a70974ef`; повтор с `--gate` (`qualification-final.json`) — `d64c6c678ed77261b4df1ba9803353e94449161e173c329fcf3da761a497b492`. Повтор завершился с кодом 1: `task_f1`, `ru_meeting:wer`.

## Статусы

| Статус | Итог |
|---|---|
| `BASELINE_VERIFIED` | 58 файлов снимка сверены с манифестом; 11 baseline-тестов, включая две реальные транскрипции, повторно прошли. |
| `AI_PROVIDER_READY` | Локально: реальный llama.cpp/Qwen, SSE, показ usage и проверка отмены. Внешний провайдер заблокирован отсутствием разрешённой конфигурации. |
| `DIARIZATION_READY` | Локальный smoke: два участника на каждом языке, DER 2.99–3.85%, проверенное переименование. Естественные беседы и перекрытия речи не квалифицированы. |
| `MEMORY_V2_READY` | Функции реализованы, квалификация частичная: поиск достиг порогов; F1 извлечения задач не достиг порога. |
| `GROUNDED_CHAT_READY` | Локальный режим с проверяемыми цитатами: 4/4 RU/EN, 6/6 точных цитат, 2/2 отказа; отдельный реальный тест записанной инъекции прошёл. |
| `MCP_READONLY_READY` | MCP SDK 2.3.0: `initialize` с `2025-11-25`, `tools/list`, `tools/call`; изоляция scopes и отзыв проверены отдельно. |
| `AVATAR_CONTRACT_READY` | Семь состояний, JSON Schema 1.0, переходы и события SSE без раскрытия рассуждений. |
| `SECURITY_GATE` | Пройден локально: REST/MCP, отзыв, проверка источников, инъекция, SSRF-валидация, аудио и каскады; Gitleaks не нашёл секретов в исходниках и истории Git. Не является допуском к публичному хостингу. |
| `SOFTWARE_PHASE_002_PASS` | Не присвоен: `task_f1` остаётся ниже порога с Turbo; в историческом локальном прогоне также не прошёл `ru_meeting:wer`. |
| `READY_FOR_REALTIME_VOICE` | Не присвоен: не пройдена квалификация точности; потоковые ASR/TTS и turn-taking не реализованы. |

Итоговый прогон: 31 pytest (25 unit, 3 integration, 3 real AI) и 2 Playwright; новый Compose `/readyz`, миграция `0002 → 0001 → 0002` и `alembic check`; сборка Web, Ruff и сканирование секретов без ошибок. Осталось прежнее предупреждение Starlette о связке `TestClient`/HTTPX.

## Измерения

Фиксированный [корпус](../tests/evaluation/corpus.json) содержит два синтетических диалога (по четыре реплики, два псевдодиктора на язык), четыре вопроса с эталонной поддержкой, два без источника, две эталонные задачи. Это smoke, не независимая оценка естественной RU/EN речи. Реальные голосовые записи Phase 001 (JFK и LibriSpeech) прошли регрессионные тесты отдельно; это не размеченный корпус диаризации.

| Метрика | Phase 001 | Phase 002 / tiny | Phase 002 / small |
|---|---:|---:|---:|
| WER EN / RU | 2.56% / 100% | 2.56% / 100% | 0% / **38.46%** |
| CER EN / RU | 2.48% / 56.55% | 2.48% / 56.55% | 0% / 16.55% |
| DER EN / RU | 56.46% / 58.83% | 2.99% / 3.85% | 2.99% / 3.85% |
| Recall@5 / MRR | 0.50 / 0.50 | 0.50 / 0.50 | 1.00 / 1.00 |
| Ответ с ожидаемой поддержкой | 2/4 | 2/4 | 4/4 |
| Корректный отказ | 1/2 | 2/2 | 2/2 |
| Совпадение цитаты, сегмента и времени | 5/5 | 3/3 | 6/6 |
| Неподтверждённые фрагменты на проверенных ответах | 0 | 0 | 0 |
| F1 задач | 0 | 0 | **0.667** |
| Первое обращение / warm p95, CPU | 0.026 / 0.026 с | 2.18 / 2.23 с | 2.05 / 2.10 с |
| Пиковый RAM контейнера LLM | — | 933 МиБ | 947 МиБ |

CPU: Intel Core Ultra 7 255H; GPU для вычислений не использован. Пиковая RAM измерена по `memory.peak` cgroup LLM-сервера, без ASR/БД. Первое обращение измерено после readiness (загрузка весов не входит); warm p95 — малый набор из трёх последующих ответов, не нагрузочная статистика. В прогоне `small` готовность аудиозаписи (включая очередь и холодные накладные расходы worker) EN/RU: около 12.3/5.1 с. Проверка неподтверждённых фрагментов означает точное совпадение с указанным источником, не независимую проверку правдивости ASR и слов говорящего.

### Диаризация и лицензии

Две локальные конфигурации измерены на тех же WAV; обе нашли двух говорящих на каждом языке. Сравнение меняет speaker encoder при той же модели сегментации. GPU и естественное перекрытие речи не квалифицированы.

| CPU-вариант с Sherpa ONNX + pyannote 3.0 | DER EN/RU | Warm обработка EN/RU | Лицензия |
|---|---|---|---|
| TitaNet-S (выбран) | 2.99% / 3.85% | 0.74 / 0.43 с | Карточка [NGC](https://catalog.ngc.nvidia.com/orgs/nvidia/nemo/models/titanet_small/-) отсылает к Apache-2.0 NeMo |
| 3D-Speaker ERes2Net Base | 2.99% / 3.85% | 1.57 / 1.06 с | [3D-Speaker](https://github.com/modelscope/3D-Speaker) Apache-2.0; повторно проверить уведомления именно артефакта перед поставкой |
| Pyannote Community-1 / NeMo Sortformer | Не измерены | Возможны GPU, отдельные стек и веса | Проверять условия конкретной модели и gated-доступ отдельно |

Sherpa ONNX и Qwen2.5 1.5B — Apache-2.0; llama.cpp и [pyannote segmentation 3.0](https://huggingface.co/pyannote/segmentation-3.0) — MIT (upstream сегментации gated, использован публичный ONNX-артефакт Sherpa). Веса не включены в код и не публикуются в CI. GPU- и CPU-числа сторонних бенчмарков не смешиваются с нашими.

Чтобы повторить сравнение, скачать [`3dspeaker...onnx`](https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/3dspeaker_speech_eres2net_base_sv_zh-cn_3dspeaker_16k.onnx) в `.local/phase002/weights/3dspeaker.onnx` (SHA-256 `f1ee61be04000b50392a63442e5dd9feaea7e81dddd494d3647cf1c3d88a1498`), затем:

```bash
uv run --locked --extra intelligence --extra worker python -m scripts.compare-phase002-diarization \
  .local/phase002/weights/nemo_en_titanet_small.onnx .local/phase002/weights/3dspeaker.onnx
```

## Контракты и изменённые файлы

- `config.py`, `llm.py`, `models_gateway.py`, `compose.intelligence.yaml`: локальная/внешняя LLM, парсинг SSE, конечные дедлайны и повторы до вывода, отмена, usage, конфигурация секрета. Внешний режим: `OPENLIFE_LLM_MODE=external`, URL `https://…/v1`, `OPENLIFE_LLM_MODEL`, предпочтительно `OPENLIFE_COMPATIBLE_KEY_FILE` из read-only secrets mount. Сервис не принимает URL от конечного пользователя. Согласие `/api/v2/chat/consent` привязано к модели и endpoint. Отзыв не может вернуть уже переданные провайдеру данные.
- `intelligence.py`, `diarization.py`, `pipeline.py`, `models_v2.py`, миграция `0002`: четыре семейства памяти, резюме, темы, предложения задач, упоминания, сроки и наблюдения с источником. Срок сохраняется в исходной формулировке, без догадки об абсолютной дате. Для старых записей legacy-поиск остаётся доступным; наблюдения и диаризация не пересчитываются автоматически.
- `memory_v2.py`, `reindex.py`: PostgreSQL FTS + pgvector с объединением рангов; ссылки, группировка повторов, метки вероятного противоречия по явно противоположным формулировкам, история ручных правок в V2. Переиндексация старых векторов командой `python -m openlife.reindex --owner UUID` после настройки модели; только 384-мерные модели. До завершения операции работает лексический поиск.
- `chat.py`, `api_v2.py`, `web/src/intelligence.tsx`, `web/nginx.conf`: отдельно `/api/v2/chat` (JSON или SSE) и исторический `/api/v1/answers`. Локальная LLM выбирает и компонует подтверждающие цитаты, не добавляя свободные утверждения; несколько источников могут быть сопоставлены в одном ответе. Чат не хранит историю на сервере и не передаёт предыдущие реплики как контекст. Отмена прерывает HTTP-поток, непроверенные дельты наружу не уходят.
- `mcp.py`: `POST /mcp` JSON-RPC/Streamable HTTP; scopes `memory:read`, `conversation:read`, `timeline:read`, `tasks:read`, `summary:read`. Управление отдельными токенами: `POST`/`GET /api/v2/mcp/tokens`, `DELETE /api/v2/mcp/tokens/{id}` с обычным UI bearer. MCP не принимает UI-токен, UI не принимает MCP-токен. Токен выдаётся однократно, срок 1–168 часов. `get_daily_summary` работает в UTC и не отправляет данные модели. Результат помечает текст недоверенным.
- `avatar.py`, `GET /api/v2/avatar/contract`: семь состояний, разрешённые переходы и JSON Schema `1.0`. События чата `request_started`, `completed`, `failed` не означают, что начато воспроизведение звука. В сообщениях только версия, номер, timestamp, событие и состояния; рассуждений модели нет.
- `tests/`, `web/tests/`, `scripts/qualify-phase002.py`, `scripts/compare-phase002-diarization.py`, `scripts/smoke-mcp.py`, [ADR 003](adr/0003-local-llm-and-delegation.md): проверка регрессий, тесты границ и воспроизводимая квалификация.

<details>
<summary>Полный список файлов относительно снимка Phase 001</summary>

- Развёртывание и конфиг: `.env.example`, `Dockerfile`, `compose.yaml`, `compose.intelligence.yaml`, `pyproject.toml`, `uv.lock`.
- Backend: `openlife/api.py`, `openlife/api_v2.py`, `openlife/avatar.py`, `openlife/chat.py`, `openlife/config.py`, `openlife/diarization.py`, `openlife/intelligence.py`, `openlife/llm.py`, `openlife/mcp.py`, `openlife/memory_v2.py`, `openlife/models_gateway.py`, `openlife/models_v2.py`, `openlife/pipeline.py`, `openlife/reindex.py`.
- Схема: `migrations/env.py`, `migrations/versions/0002_intelligence.py`.
- Web: `web/nginx.conf`, `web/src/intelligence.tsx`, `web/src/main.tsx`, `web/tests/intelligence.spec.ts`.
- Тесты: `tests/evaluation/corpus.json`, `tests/test_phase002.py`, `tests/test_phase002_integration.py`, `tests/test_phase002_live.py`.
- Скрипты: `scripts/compare-phase002-diarization.py`, `scripts/fetch-phase002-models.sh`, `scripts/prepare-phase002-audio.py`, `scripts/qualify-phase002.py`, `scripts/smoke-mcp.py`.
- Документация: `README.md`, `docs/adr/0003-local-llm-and-delegation.md`, `docs/phase-002-qualification-plan.md`, `docs/phase-002.md`.

</details>

Для безопасности публичной эксплуатации остаются sandbox декодера, усиленный контроль egress и аудит, квоты и нагрузочное тестирование. Для Phase 003 по realtime voice сначала нужны RU ASR и задачи выше порога на независимом разрешённом корпусе; далее — отдельные latency/turn-taking/TTS-испытания и дизайн согласий. Репозитории НЕШТАТ, `LICENSE` и аппаратные компоненты не затрагивались.
