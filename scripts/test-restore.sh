#!/usr/bin/env bash
# Read a backup into fresh volumes. Never starts the restored scheduler or worker.
set -euo pipefail
dir=${1:?usage: bash scripts/test-restore.sh BACKUP_DIRECTORY}
[[ -s $dir/openlife.dump && -s $dir/objects.tar ]]
project="openlife-restore-${RANDOM}-$$"
stack=(docker compose -p "$project" --env-file "${OPENLIFE_ENV_FILE:-.env}" -f compose.yaml)
trap '"${stack[@]}" down -v --remove-orphans >/dev/null' EXIT
"${stack[@]}" up -d --wait db
"${stack[@]}" exec -T db pg_restore --exit-on-error -U openlife -d openlife < "$dir/openlife.dump"
"${stack[@]}" run --rm --no-deps -T --entrypoint tar s3 -C /data -xf - < "$dir/objects.tar"
"${stack[@]}" up -d --wait s3
"${stack[@]}" run --rm --no-deps -T api python - <<'PY'
import hashlib
from sqlalchemy import select
from sqlalchemy.orm import Session
from openlife.db import engine
from openlife.models import Recording
from openlife.config import settings
from openlife.storage import s3

with Session(engine()) as db:
    record = db.scalar(select(Recording).where(Recording.status == "ready").limit(1))
    if record is None:
        raise SystemExit("No completed recording to validate in the restored database")
    obj = s3().get_object(Bucket=settings().s3_bucket, Key=record.object_key)
    with obj["Body"] as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != record.sha256:
            raise SystemExit("Restored audio checksum mismatch")
print("Verified restored database and recording contents")
PY
