# Локальная разработка

Для разработки в Linux нужны Python 3.12, uv, Node.js 22 с npm, FFmpeg и Docker Compose. Из корня проекта:

```bash
make back     # инфраструктура, миграции, API, worker, scheduler и Vite
make status
make stop     # останавливает процессы приложения
```

Фронтенд: <http://127.0.0.1:5173/app>. Логи: `.local/logs/`. PostgreSQL, Redis и S3 можно остановить отдельно командой `make infra-down`.

Новый экран размещайте в соответствующем `web/src/features/` и подключайте в `web/src/app.tsx`. Общие элементы анимации и индикаторы состояния — в `web/src/motion/`. Серверная логика протокола: `openlife/meetings/domain.py` — шаблоны и проекция данных, `summary.py` — извлечение из стенограммы, `export.py` — форматы документов, `api.py` — HTTP-маршруты. Точки запуска API, worker и scheduler перечислены в `compose.yaml`.

Для проверки интерфейса без Docker: установите зависимости через `npm --prefix web ci`, один раз выполните `(cd web && npx playwright install chromium --only-shell)`, затем `npm --prefix web run test:ui`. Playwright откроет сборку на `127.0.0.1:4175` с тестовыми ответами API. Для снимков узкого и широкого экранов добавьте `OPENLIFE_SYNTHETIC_SCREENSHOTS=1` перед командой; результаты попадут в `web/test-results/`.

## Как отправить изменение с проверками

1. Создайте ветку от актуального `main`: `git switch -c feature/название`.
2. Для локальных проверок нужны Git, uv, Node 22, FFmpeg и Docker. Установите зависимости: `uv sync --locked --python 3.12` и `npm --prefix web ci`.
3. Один раз в своём клоне включите `git config --local core.hooksPath .githooks`. Если у вас уже есть собственные hooks, вызовите `bash scripts/check-fast.sh` из существующего `pre-push`.
4. Отметьте только файлы вашей задачи (`git add <файл>`), проверьте `git diff --cached`, сделайте commit и `git push -u origin HEAD`. Перед push запускаются Ruff, проверка форматирования, backend unit-тесты, скан секретов, сборка Web и Vitest. Любая ошибка останавливает push. Отдельный запуск: `bash scripts/check-fast.sh`.
5. Откройте pull request в `main`. GitHub Actions повторяет fast-проверки уже для отправленного кода. Для обязательного контроля владелец репозитория один раз настраивает **Settings → Rules → Rulesets → main**: Require a pull request before merging, Require status checks to pass → `fast`. Выберите проверку после первого запуска workflow. Локальный hook сам по себе не защищает `main`.

Для изменений API и БД: `bash scripts/test-free-core.sh -q` на одноразовых томах. Проверка с настоящим ASR, SMTP и восстановлением описана в [руководстве Free V1](deploy/FREE_V1.md); выполняйте её в разрешённом тестовом контуре. Отправка кода не выкладывает сервис автоматически.

GitHub Actions проверяет Compose с пустой базой, вход через настоящий API и интерфейс с тестовыми ответами. Это не проверка качества распознавания. Перед выпуском отдельно прогоните сценарий с письмом, доступными моделями и синтетической записью. Если модели недоступны, результат этой проверки остаётся неподтверждённым независимо от статуса GitHub Actions.
