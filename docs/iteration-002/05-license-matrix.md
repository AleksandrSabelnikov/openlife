# Iteration 002 — Матрица лицензий

Основание: наш репозиторий — **Apache-2.0** (`LICENSE`, не изменяется). Полная таблица существующих зависимостей — в [docs/audit.md](../audit.md); здесь — лицензии исследованных проектов и правила заимствования.

## 1. Исследованные проекты

| Проект | Ревизия | Лицензия | Условия при копировании |
| --- | --- | --- | --- |
| Omi (BasedHardware/omi) | `0c0d83a7` | MIT | сохранить «Copyright (c) 2024 Based Hardware Contributors» + текст лицензии в NOTICE; копировать только self-contained модули (см. 04) |
| meetily (Zackriya-Solutions) | `2166bc6f` | MIT | то же; «Copyright (c) 2024 Zackriya Solutions» |
| hyprnote (plainspace) | `58040f6d` | MIT | «Copyright (c) 2023-present Fastrepl, Inc.» |
| Scriberr (rishikanthc) | `a353078f` | MIT | стандартная атрибуция |
| faster-whisper (SYSTRAN) | `6cb639e7` | MIT | уже в стеке (lock 1.2.1) |
| silero-vad (snakers4) | `446da2ad` | MIT | модель v6 ONNX — MIT (Silero) |
| pyannote-audio | `c2b12c5a` | MIT (код) | **модели gated**: `speaker-diarization-community-1` — принять условия HF-модели + токен оператора; кодом это не покрывается |
| whisperX (m-bain) | `8d8e43bf` | MIT | torch-стек — не в MVP |
| assistant-ui | `98c2aa08` | MIT | AgentbaseAI Inc.; версии 0.x — пин минора |

Все — разрешительные (MIT) → совместимы с Apache-2.0 **односторонне**: MIT-код можно включать в Apache-2.0-продукт; нужно только сохранить уведомление об авторстве и лицензию (NOTICE/README-секция «Заимствовано из»).

## 2. Модели (веса) — отдельные условия

| Модель | Условия | Статус |
| --- | --- | --- |
| Whisper large-v3-turbo (CT2-кванты Systran) | Apache-2.0 (Whisper) | кандидат CPU-ASR, зафиксирован |
| Silero VAD v6 ONNX | MIT | включается в образ (2.2 МБ) |
| pyannote segmentation-3.0 (ONNX через Sherpa) | MIT, upstream gated; используем публичный ONNX-артефакт Sherpa | уже в стеке (Phase 002) |
| TitaNet-S (NeMo) | Apache-2.0 по карточке NGC | уже в стеке (Phase 002) |
| Qwen2.5 1.5B (llama.cpp) | Apache-2.0 | уже в стеке (Phase 002) |
| paraphrase-multilingual-MiniLM (FastEmbed ONNX) | Apache-2.0 | уже в стеке |
| pyannote community-1 (будущее) | gated HF conditions | только при явном согласии оператора + токене |

## 3. Существующие зависимости (кратко, полностью — audit.md)

MIT: FastAPI, Pydantic, SQLAlchemy, Alembic, pgvector-python, Argon2, faster-whisper/CT2, React, Vite, Tailwind, TS. BSD: Uvicorn, Starlette, HTTPX, PyAV. PostgreSQL License: PostgreSQL/pgvector. Apache-2.0: boto3, FastEmbed, SeaweedFS, Playwright. **LGPL-3.0: Dramatiq** (условия соблюдены: отдельный процесс, возможность замены). **GPLv2+: FFmpeg** (Debian-сборка) — отдельный процесс, уведомления при распространении образов. MPL-2.0/CC-BY-4.0 — транзитивные (certifi, tqdm, caniuse-lite).

## 4. Правила заимствования для Iteration 003+

1. Копируемый код (TAKE из 04) — в NOTICE.md с указанием проекта, ревизии, пути исходного файла, лицензии.
2. Заимствованные **константы/параметры** (VAD) — атрибуция в коммите + NOTE в коде (MIT не требует, но держим дисциплину).
3. **Не копировать** ничего из `firestore.rules`, GCP-манифестов, Stripe/IAP, push/FCM-кода Omi.
4. Gated-модели (pyannote community-1) — не включать в образ без зафиксированного согласия оператора (флаг + документ).
5. Мы не публикуем образы — условия LGPL/GPL соблюдаются через процессные границы (Dramatiq/FFmpeg — отдельные контейнеры); при будущей публикации — SBOM + source-available пакет.

## Статус

LICENSE_AUDIT_READY: лицензии всех 9 проектов + моделей + правил заимствования зафиксированы; конфликтов с Apache-2.0 не обнаружено.
