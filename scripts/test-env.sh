#!/usr/bin/env bash
set -euo pipefail
set -a
source .env
set +a
export OPENLIFE_INTEGRATION=1
export OPENLIFE_DATABASE_URL="${OPENLIFE_DATABASE_URL/@db:5432/@127.0.0.1:${OPENLIFE_TEST_DB_PORT:-55432}}"
export OPENLIFE_REDIS_URL="redis://127.0.0.1:${OPENLIFE_TEST_REDIS_PORT:-56379}/0"
export OPENLIFE_S3_ENDPOINT="http://127.0.0.1:${OPENLIFE_TEST_S3_PORT:-59000}"
export OPENLIFE_MODEL_CACHE=".local/models"
exec "$@"
