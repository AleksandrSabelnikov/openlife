# Локальная разработка

Для разработки в Linux или macOS нужны Python 3.12, uv, Node.js 22 с npm, FFmpeg и Docker Compose. Из корня проекта:

```bash
make back     # инфраструктура, миграции, API, worker, scheduler и Vite
make status
make stop     # останавливает процессы приложения
```

Фронтенд: <http://127.0.0.1:5173/>. Если порт занят, скрипт выбирает следующий свободный и показывает адрес в `make status`. Для фиксированного порта задайте `OPENLIFE_LOCAL_WEB_PORT`. Логи: `.local/logs/`. PostgreSQL, Redis и S3 можно остановить отдельно командой `make infra-down`.

Новый экран размещайте в соответствующем `web/src/features/` и подключайте в `web/src/app.tsx`. Общие элементы анимации и индикаторы состояния — в `web/src/motion/`. Серверная логика протокола: `openlife/meetings/domain.py` — шаблоны и проекция данных, `summary.py` — извлечение из стенограммы, `export.py` — форматы документов, `api.py` — HTTP-маршруты. Точки запуска API, worker и scheduler перечислены в `compose.yaml`.

Для проверки интерфейса без Docker: установите зависимости через `npm --prefix web ci`, один раз выполните `(cd web && npx playwright install chromium --only-shell)`, затем `npm --prefix web run test:ui`. Playwright откроет сборку на `127.0.0.1:4175` с тестовыми ответами API. Для снимков узкого и широкого экранов добавьте `OPENLIFE_SYNTHETIC_SCREENSHOTS=1` перед командой; результаты попадут в `web/test-results/`.

## Мобильный клиент

В `mobile/` выполните `npm ci` на Node.js 22.24 или новее, затем `npm run ios -- --device` с Xcode и CocoaPods или `npm run android -- --device` с Android SDK. Для проверки фоновой записи нужна нативная сборка с разрешениями из `app.json`.

Введите HTTPS-адрес своей установки OpenLife и данные существующего аккаунта. GitHub Pages показывает только демо. Запишите короткую фразу, заблокируйте экран, продолжите разговор и сохраните запись. Проверьте, что черновик переживает перезапуск, а после отправки отображается один раз в дне начала записи. Для расшифровки нужен настроенный ASR. Касание решения или задачи открывает цитату с таймкодом.

Проверки из `mobile/`: `npm run typecheck`, `npm run lint`, `npm test`, `npx expo export --platform all`.

## Как отправить изменение с проверками

1. Создайте ветку от актуального `main`: `git switch -c feature/название`.
2. Для локальных проверок нужны Git, uv, Node 22, FFmpeg и Docker. Установите зависимости: `uv sync --locked --python 3.12` и `npm --prefix web ci`.
3. Один раз в своём клоне включите `git config --local core.hooksPath .githooks`. Если у вас уже есть собственные hooks, вызовите `bash scripts/check-fast.sh` из существующего `pre-push`.
4. Отметьте только файлы вашей задачи (`git add <файл>`), проверьте `git diff --cached`, сделайте commit и `git push -u origin HEAD`. Перед push запускаются Ruff, проверка форматирования, backend unit-тесты, скан секретов, сборка Web и Vitest. Любая ошибка останавливает push. Отдельный запуск: `bash scripts/check-fast.sh`.
5. Откройте pull request в `main` и укажите связанную задачу. В `NESHTAT/openlife` защищённая ветка принимает изменения только через PR. Перед объединением обновите ветку относительно `main`, дождитесь успешных `fast` и `acceptance` и закройте обсуждения после исправлений. Внешнее одобрение не обязательно. Удаление и принудительная перезапись `main` запрещены.

Для изменений API и БД: `bash scripts/test-free-core.sh -q` на одноразовых томах. Проверка с настоящим ASR, тестовым SMTP и восстановлением описана в [руководстве по развёртыванию](deploy/README.md#проверка-и-восстановление).

## GitHub Actions

При отправке изменений и в pull request проверяются сборки приложения и демо, миграции, API, браузерные сценарии с тестовыми данными, а также регистрация и сессии на одноразовом Compose-стенде. Для этих проверок не нужны приватные провайдеры.

Чтобы дополнительно проверить настоящие модели, запустите **OpenLife acceptance → Run workflow → live_models** из доверенной ветки. Заранее добавьте в секрет `OPENLIFE_CI_MODEL_ENV` строки `.env` только для тестовых ASR и эмбеддингов: `OPENLIFE_REMOTE_ASR_URL`, `OPENLIFE_COMPATIBLE_URL`, `OPENLIFE_EMBEDDING_MODEL`, `OPENLIFE_EMBEDDING_DIM` и, если нужны, ключи тестовых провайдеров. Сервисы должны быть доступны из контейнеров на runner. Используются открытые аудиофайлы с проверкой SHA-256 и синтетическая речь eSpeak NG. Не копируйте рабочий `.env`.

Публикация демо — отдельный [ручной процесс](deploy/README.md#демо-на-github-pages).

## Зависимости и безопасность

Dependabot проверяет Python, npm, GitHub Actions и Docker еженедельно. Исправления известных уязвимостей включены отдельно. Перед объединением проверяйте изменения lock-файлов и совместимость версий. CodeQL анализирует Python, JavaScript/TypeScript и workflows. Об уязвимостях сообщайте [приватно](SECURITY.md).
