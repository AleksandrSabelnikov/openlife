#!/usr/bin/env bash
# Destructive tests are scoped to a newly generated Compose project and synthetic credentials.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root"
tmp="$(mktemp -d)"
export OPENLIFE_ENV_FILE="$tmp/.env"
export OPENLIFE_TEST_DB_PORT="${OPENLIFE_TEST_DB_PORT:-58432}" OPENLIFE_TEST_REDIS_PORT="${OPENLIFE_TEST_REDIS_PORT:-58379}" OPENLIFE_TEST_S3_PORT="${OPENLIFE_TEST_S3_PORT:-59200}"
dc=(docker compose --env-file "$OPENLIFE_ENV_FILE" -p "ol-free-core-$$-$RANDOM" -f compose.yaml -f compose.test.yaml)
trap '"${dc[@]}" down -v >/dev/null 2>&1 || true; rm -rf "$tmp"' EXIT
(cd "$tmp" && python3 "$root/scripts/configure.py")
"${dc[@]}" up -d --wait db redis s3
set -a
source "$OPENLIFE_ENV_FILE"
set +a
export OPENLIFE_DATABASE_URL="${OPENLIFE_DATABASE_URL/@db:5432/@127.0.0.1:$OPENLIFE_TEST_DB_PORT}"
export OPENLIFE_REDIS_URL="redis://127.0.0.1:$OPENLIFE_TEST_REDIS_PORT/0" OPENLIFE_S3_ENDPOINT="http://127.0.0.1:$OPENLIFE_TEST_S3_PORT"
export OPENLIFE_INTEGRATION=1 OPENLIFE_TEST_AUTH=true OPENLIFE_DEPLOYMENT_MODE=community
export OPENLIFE_PUBLIC_URL=http://127.0.0.1 OPENLIFE_SMTP_HOST='' OPENLIFE_EMAIL_FROM=''
export OPENLIFE_LLM_MODE=off OPENLIFE_REMOTE_ASR_URL='' OPENLIFE_COMPATIBLE_URL=http://127.0.0.1:9/v1 OPENLIFE_EMBEDDING_DIM=384
.venv/bin/alembic upgrade head
.venv/bin/alembic downgrade 0013
.venv/bin/alembic upgrade head
.venv/bin/python -m openlife.storage
.venv/bin/pytest -m 'not real_ai' "$@"
