# Бэкап и восстановление

`bash scripts/backup.sh` делает холодный бэкап запущенного Compose-проекта:

- `openlife.dump` — PostgreSQL, `pg_dump -Fc` (сжатый, выборочное восстановление по таблицам);
- `objects.tar` — том S3 (SeaweedFS mini, всё хранилище объектов под `/data`);
- `MANIFEST.txt` — проект, время, git-ревизия и ключевые настройки моделей.

Хранится в `.local/backups/openlife-<YYYYmmdd-HHMMSS>/`, держатся 7 последних.
Том `postgres` и `.env` бэкапом не покрываются: пароли/URL живут в `.env`
(файл с правами 0600, не публикуется), а `docker compose down -v` стирает том —
перед этим делать бэкап.

## Восстановление на чистой машине

```bash
# 1. Развернуть код на нужной ревизии из MANIFEST.txt, сгенерировать .env:
python3 scripts/configure.py

# 2. Поднять стек без миграций-зависимостей:
docker compose up -d db
# 3. Загрузить дамп:
docker compose exec -T db pg_restore -U openlife -d openlife --no-owner \
  < .local/backups/openlife-<ts>/openlife.dump

# 4. Вернуть объекты S3:
docker compose exec -T s3 tar -xf - -C /data < .local/backups/openlife-<ts>/objects.tar

# 5. Поднять остальной стек:
docker compose up -d --build
```

`pg_restore` на пустую БД включает миграции как обычные данные — `alembic_version`
восстанавливается из дамба, поэтому `migrate`-джоб увидит актуальную ревизию.
Если БД не пустая: `--clean` (с риском по данным) или восстановить в новую БД
и переключить `OPENLIFE_DATABASE_URL`.

Горячее восстановление одного пользователя: `pg_restore -Fc` поддерживает
выборочное чтение (`pg_restore -l` список, `pg_restore --table=...`), но проще
восстановить весь дамп во вторую БД и перенести строки по `user_id`.

## Что бэкап не покрывает

- `.env` (секреты: генерируется `scripts/configure.py`);
- кэш моделей `models`-том и `.local/models` (перескачиваются);
- состояние очереди Redis (не источник истины: планировщик перебрасывает
  `queued`-работы по `next_run_at`);
- временные файлы загрузки в `/tmp` (tmpfs, живут на время загрузки).
