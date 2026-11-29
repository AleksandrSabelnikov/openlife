# OpenLife

OpenLife — самостоятельно развёртываемое web-приложение для памяти о разговорах: запись с микрофона или загрузка аудио, расшифровка с таймкодами, протокол встречи, задачи, память и диалоги с цитатами-источниками. Ответ по источникам показывает выдержки из расшифровки, а не выдаёт содержание разговора за факт. Для работы не нужен аккаунт у AI-провайдера или доступ к НЕШТАТ.

## Разделы приложения

- `/` — публичная страница; `/login`, `/register`, `/forgot-password`, `/reset-password`.
- `/onboarding` — четыре шага для нового пользователя (имя, возможности, согласия, готово).
- `/app` — «Сегодня»: разговоры, прослушивание, задачи и важные моменты за день.
- `/app/conversations` и `/app/conversations/{id}` — архив и карточка разговора: плеер с waveform, синхронная расшифровка, протокол DOCX, задачи и отмеченные моменты, экспорт MD/JSON, закладки, переименование спикеров.
- `/app/upload` — загрузка аудио (идемпотентная повторная отправка, восстановление после потерянного ответа).
- `/app/record` — запись с микрофона: пауза, отметки важных моментов, офлайн-восстановление (чанки в IndexedDB).
- `/app/memory`, `/app/tasks`, `/app/ai` — память, задачи (свои и из записей) и диалоги (режимы «выдержки»/«модель», область поиска, история, агент с поручениями).
- `/app/settings` — профиль, тема, согласия, срок хранения, распознавание, смена пароля, сессии, вебхуки, удаление аккаунта.
- `/admin` — операторский обзор: пользователи, работы, модели, учёт использования, здоровье. Доступен учётным записям с `is_admin`.

**Self-hosted email.** SMTP не обязателен (`OPENLIFE_SMTP_HOST` и др. — опциональные поля в [.env.example](.env.example)). Без почтового канала `POST /api/v1/auth/forgot` возвращает одноразовый токен сброса в ответе (механизм задокументирован для self-hosted), а первый зарегистрированный пользователь становится оператором (`is_admin`). Email-верификация при отсутствии SMTP считается подтверждённой.

## Запуск

Нужны Docker Engine, Compose v2+, Python 3.12 для генерации конфига и интернет для первой сборки и загрузки моделей. Проверяемая конфигурация — Linux x86_64 с CPU.

```bash
python3 scripts/configure.py
docker compose up -d --build --wait
curl -fsS http://localhost:8080/readyz
```

Для рабочей конфигурации с локальным чатом, диаризацией и настроенным Whisper Turbo запустите **тот же** проект `openlife` на `:8080`, не создавая второй фронт:

```bash
bash scripts/fetch-phase002-models.sh
docker compose -p openlife -f compose.yaml -f compose.intelligence.yaml \
  -f compose.whisper-gpu.yaml up -d --build --wait
```

Если GPU-сервер недоступен или не нужен, уберите `-f compose.whisper-gpu.yaml`. Чтобы остановить рабочую конфигурацию с профилями, используйте те же файлы Compose с `down` без `-v`.

Откройте <http://localhost:8080>, выберите аудиофайл (или перетащите его), войдите, разрешите обработку и нажмите **«Загрузить»**. Статус обработки обновляется автоматически; после готовности откройте черновик протокола — выдержки, решения, поручения и сроки со ссылками на слова записи. Для пересылки скачайте DOCX; дословная расшифровка с таймкодами — в блоке **«Расшифровка»**. Повторная загрузка идентичного файла открывает сохранённый протокол без повторной обработки. Первый запуск ASR и embeddings скачивает модели в том `models`. По умолчанию: максимум **320 МиБ** и **65 минут** на запись, хранение 30 дней с загрузки. Существующий `.env` может переопределять размер через `OPENLIFE_MAX_UPLOAD_BYTES`. Сгенерированный `.env` имеет режим `0600`; настройки перечислены в [.env.example](.env.example). Не публикуйте `.env`. [Главная, студия и проверка компаньона](docs/nesh-companion.md).

Compose по умолчанию открывает только Web на loopback. `/healthz` проверяет процесс; `/readyz` — доступность мигрированной БД, Redis и S3, но не наличие загруженных весов и не состояние очереди; `/metrics` — операторские агрегаты в Prometheus text format (для Prometheus/Grafana в доверенной сети). `docker compose down` останавливает сервисы и сохраняет данные. Перед удалённым доступом см. [ограничения безопасности](docs/architecture.md#границы-безопасности).

## Бэкап

`bash scripts/backup.sh` копирует PostgreSQL (`pg_dump -Fc`) и том S3 в `.local/backups/openlife-<timestamp>/` (хранятся 7 последних). Схемы восстановления — в [docs/backup.md](docs/backup.md).

## Проверка

```bash
uv sync --locked --extra worker
uv run ruff check .
uv run pytest -m 'not integration and not real_ai'

# Только отдельный тестовый проект; не подключайте production-данные.
docker compose -p openlife-test -f compose.yaml -f compose.test.yaml up -d --wait db redis s3
bash scripts/test-env.sh uv run alembic upgrade head
bash scripts/test-env.sh uv run alembic check
bash scripts/test-env.sh uv run python -m openlife.storage
bash scripts/test-env.sh uv run pytest -m integration

# Полный Compose-контур, запущенный как описано выше.
bash scripts/fetch-test-audio.sh
OPENLIFE_E2E_URL=http://localhost:8080 uv run pytest -m real_ai
npm --prefix web ci
npm --prefix web run build
npm --prefix web test
(cd web && npx playwright install chromium --only-shell)
npm --prefix web run smoke
bash scripts/check-secrets.sh
```

Для локальных unit/integration-тестов нужен системный FFmpeg. Для браузерного теста может понадобиться установка системных зависимостей Chromium (`playwright install --with-deps`).

- [Архитектура и безопасность](docs/architecture.md)
- [REST, OpenAPI и путь к MCP](docs/integration.md)
- [Аудит исходного состояния и лицензий](docs/audit.md)
- [Отчёт Phase 001](docs/phase-001.md)
- [Phase 002: локальный чат, MCP и квалификация](docs/phase-002.md)
- [Неш: запись с микрофона, живые статусы, виджеты и студия сцен](docs/nesh-companion.md)
- [Iteration 003: аудит](docs/iteration-003/01-audit.md) · [исследование](docs/iteration-003/02-research.md) · [архитектура](docs/iteration-003/03-architecture.md)
- [ADR 001](docs/adr/0001-software-foundation.md) · [ADR 002](docs/adr/0002-provenance-and-privacy.md)

Код OpenLife — [Apache-2.0](LICENSE). Лицензии сторонних компонентов и весов самостоятельны. Аппаратные компоненты в Phase 001 не разрабатываются.
