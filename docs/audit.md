# Исходный аудит и лицензии

## Baseline, 2026-11-26

- Working tree чист; ветка `main` отслеживала `origin/main`, обе указывали на `c46c34b` (`Initial commit`). `origin/HEAD → origin/main`; других локальных или remote-tracking веток не было.
- Единственный отслеживаемый файл — `LICENSE` (Apache-2.0). README, код и декларации зависимостей отсутствовали. Существующий `LICENSE` не изменялся. Не обнаружено конфликтов для реализации.

## Добавленные зависимости

Проверены метаданные установленных Python-дистрибутивов и `web/package-lock.json`; для `py_rust_stemmers` без SPDX в метаданных проверен файл `LICENSE` в wheel (MIT). Выводы относятся к выбранным пакетам/вариантам, а не ко всем транзитивным библиотекам OCI-образов.

| Компоненты | Лицензия / условие |
| --- | --- |
| FastAPI, Pydantic, SQLAlchemy, Alembic, pgvector Python, Argon2 bindings | MIT |
| PostgreSQL и pgvector server extension | PostgreSQL License |
| Uvicorn, Starlette, HTTPX, PyAV (Python-обвязка) | BSD |
| boto3, FastEmbed и SeaweedFS | Apache-2.0 |
| Redis Server **7.2**, redis-py | BSD-3-Clause для выбранной ветки сервера; MIT для клиента |
| Dramatiq, Psycopg и Psycopg binary | LGPL-3.0 (Dramatiq допускает later); сохранить возможность замены и выполнить условия при поставке образов |
| FFmpeg из Debian Bookworm | Debian сборка включает GPL v2+ компоненты; FFmpeg запускается отдельным процессом; при распространении образов нужны уведомления и соблюдение условий исходников |
| faster-whisper, CTranslate2 и Systran tiny | MIT |
| `sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2`, Qdrant ONNX quantized weights | Apache-2.0 согласно model cards |
| React, Vite, Tailwind, TypeScript, Playwright | MIT / MIT / MIT / Apache-2.0 / Apache-2.0 |
| Транзитивные Python и npm | Включают MPL-2.0 (например, certifi, tqdm и Lightning CSS), CC-BY-4.0 (`caniuse-lite`, данные для сборки), MIT/BSD/Apache и другие разрешительные лицензии |

Аудит исходников не заменяет SBOM и комплект уведомлений/доступных исходников для распространения бинарных образов. Образы Phase 001 собираются локально, pipeline не публикует их.

## Тестовый звук

`jfk.flac` — 11-секундный отрывок публичной инаугурационной речи президента США, 20 января 1961 г. ([JFK Library](https://www.jfklibrary.org/archives/other-resources/john-f-kennedy-speeches/inaugural-address-19610120)). Используется публичная правительственная запись речи из [набора тестов Whisper](https://github.com/openai/whisper/blob/main/tests/jfk.flac); контрольная сумма проверяется при загрузке. Аудиофайл и веса не хранятся в репозитории.

`librispeech.wav` — `1272-128104-0000` из [LibriSpeech ASR, OpenSLR 12](https://www.openslr.org/12) (CC BY 4.0; Panayotov et al., запись LibriVox), декодированный WAV через [зеркало выборки](https://huggingface.co/datasets/hf-internal-testing/librispeech_asr_dummy). Контрольная сумма проверяется; загрузчик не сохраняет временные URL.
