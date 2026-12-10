#!/usr/bin/env bash
# Локальное окружение для запуска OpenLife без Docker Compose.
# Подставляет 127.0.0.1-порты из infra-local.sh (PostgreSQL/Redis/S3).
set -euo pipefail
set -a
source .env
set +a
export OPENLIFE_INTEGRATION=1
export OPENLIFE_DATABASE_URL="${OPENLIFE_DATABASE_URL/@db:5432/@127.0.0.1:${OPENLIFE_LOCAL_DB_PORT:-15432}}"
export OPENLIFE_REDIS_URL="redis://127.0.0.1:${OPENLIFE_LOCAL_REDIS_PORT:-16379}/0"
export OPENLIFE_S3_ENDPOINT="http://127.0.0.1:${OPENLIFE_LOCAL_S3_PORT:-19000}"
exec "$@"
