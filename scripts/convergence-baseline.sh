#!/usr/bin/env bash
# Migrations and integration tests against disposable, loopback-only storage.
# Never source the deployment .env into pytest. The model endpoint is inert.
set -euo pipefail
repo="$(cd "$(dirname "$0")/.." && pwd)"
dir=$(mktemp -d "${TMPDIR:-/tmp}/openlife-convergence.XXXXXXXX")
export OPENLIFE_TEST_DB_PORT=56432 OPENLIFE_TEST_REDIS_PORT=57379 OPENLIFE_TEST_S3_PORT=59100
export POSTGRES_PASSWORD="$(openssl rand -hex 18)" OPENLIFE_S3_ACCESS_KEY=test-local OPENLIFE_S3_SECRET_KEY="$(openssl rand -hex 18)"
export OPENLIFE_DATABASE_URL="postgresql+psycopg://openlife:${POSTGRES_PASSWORD}@127.0.0.1:56432/openlife"
export OPENLIFE_S3_ENDPOINT=http://127.0.0.1:59100 OPENLIFE_REDIS_URL=redis://127.0.0.1:57379/0
export OPENLIFE_COMPATIBLE_URL=http://127.0.0.1:1/v1 OPENLIFE_EMBEDDING_MODEL=test OPENLIFE_INTEGRATION=1
export OPENLIFE_ENV_FILE=/dev/null OPENLIFE_TEST_AUTH=true OPENLIFE_PUBLIC_URL=http://127.0.0.1
cd "$dir"
echo "Test evidence: $dir"
project="openlife-qa-$(basename "$dir" | tr '[:upper:]' '[:lower:]' | tr . -)"
compose=(docker compose --env-file /dev/null -p "$project" -f "$repo/compose.yaml" -f "$repo/compose.test.yaml")
trap '"${compose[@]}" down -v >/dev/null' EXIT
"${compose[@]}" up -d --wait db redis s3
export PYTHONPATH="$repo"
cp "$repo/alembic.ini" .
ln -s "$repo/migrations" .
bin="$repo/.venv/bin"
"$bin/alembic" upgrade 0009
"$bin/python" "$repo/scripts/check-convergence-migration.py" seed
"$bin/alembic" upgrade head
"$bin/python" "$repo/scripts/check-convergence-migration.py" verify
"$bin/python" "$repo/scripts/check-convergence-migration.py" register
if "$bin/alembic" downgrade 0009 >downgrade-with-device.log 2>&1; then
    echo "Unexpected lossy downgrade" >&2
    exit 1
fi
grep -q "registered devices exist" downgrade-with-device.log
echo "0010: refused downgrade with a registered session"
"$bin/python" "$repo/scripts/check-convergence-migration.py" revoke
"$bin/alembic" downgrade 0009
"$bin/python" "$repo/scripts/check-convergence-migration.py" verify
"$bin/alembic" downgrade base
"$bin/alembic" upgrade head
"$bin/alembic" check
"$bin/python" -m openlife.storage
"$bin/pytest" "$repo/tests" -q -m integration --tb=short | tee integration.log
if [[ ${OPENLIFE_CHECK_WIRE:-0} == 1 ]]; then
    uv pip install --target "$dir/ws-runtime" -r "$repo/scripts/realtime-requirements.txt"
    PYTHONPATH="$dir/ws-runtime:$repo" "$bin/python" "$repo/scripts/check-realtime-wire.py"
fi
