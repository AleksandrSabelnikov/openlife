# OpenLife на компьютере

В [GitHub Releases](https://github.com/NESHTAT/openlife/releases) выберите выпуск с архивом для вашей системы. Если в выпуске есть только **Source code**, готовых сборок для него нет.

| Система | Архив | Запуск из распакованной папки OpenLife |
|---|---|---|
| macOS, Apple Silicon | `OpenLife-macOS-arm64.zip` | `./OpenLife` |
| Windows 11, x64 | `OpenLife-Windows-x86_64.zip` | `.\OpenLife.exe` |
| Linux, x64 (Ubuntu 24.04) | `OpenLife-Linux-x86_64.zip` | `./OpenLife` |

1. Установите и запустите [Docker Desktop](https://docs.docker.com/desktop/) в режиме Linux-контейнеров. На Linux подойдёт Docker Engine с Compose v2. Python, Git и Node.js на компьютере не нужны.
2. Сверьте SHA-256 архива с соседним `.sha256` (`shasum -a 256` на Mac, `Get-FileHash` в PowerShell, `sha256sum` в Linux). Сборки без подписи разработчика. Распакуйте весь архив, оставьте папку `runtime` рядом с программой.
3. Откройте терминал в папке OpenLife и выполните команду из таблицы. Если распаковщик сбросил права запуска на Mac или Linux, выполните `chmod +x OpenLife`. Первая сборка загружает зависимости через интернет.
4. Откроется [локальный кабинет](http://localhost:18081/app). Создайте аккаунт. Закрытие браузера не останавливает сервисы.

Для остановки добавьте к команде `stop`, например `./OpenLife stop`. Повторный запуск использует те же данные. Проект Docker Compose называется `openlife-desktop`. База и записи находятся в его томах Docker. Не удаляйте тома при обновлении.

Храните резервную копию настроек вместе с резервной копией базы и записей в защищённом месте. В файле `.env` находятся пароли и ключ шифрования личных подключений:

- macOS: `~/Library/Application Support/OpenLife/.env`
- Windows: `%LOCALAPPDATA%\OpenLife\.env`
- Linux: `${XDG_DATA_HOME:-~/.local/share}/OpenLife/.env`

Для обновления остановите старую версию, сделайте резервную копию, распакуйте новый архив отдельно и запустите его. Используйте тот же локальный Docker и пользователя системы.
