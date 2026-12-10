#!/usr/bin/env bash
# Disposable full-stack test. Requires configured ASR/embedding servers and a synthetic audio fixture.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
cd "$root"
tmp=$(mktemp -d)
project="openlife-journey-${RANDOM}-$$"
export OPENLIFE_ENV_FILE="$tmp/.env" JOURNEY_CERTS="$tmp/certs"
export OPENLIFE_BACKEND_IMAGE="$project-backend" OPENLIFE_WEB_PORT="${JOURNEY_WEB_PORT:-58180}"
export JOURNEY_MAIL_PORT="${JOURNEY_MAIL_PORT:-58225}"
compose=(docker compose --env-file "$OPENLIFE_ENV_FILE" -p "$project" -f compose.yaml -f compose.journey.yaml)
if [[ -n ${JOURNEY_SPEAKER_MODELS:-} ]]; then
  for model in segmentation embedding; do
    [[ -s "$JOURNEY_SPEAKER_MODELS/$model.onnx" ]] || { echo "Missing speaker fixture: $model.onnx" >&2; exit 1; }
  done
  export OPENLIFE_SPEAKER_IMAGE="$project-speaker"
  export OPENLIFE_SPEAKER_MODELS_DIR="$JOURNEY_SPEAKER_MODELS"
  compose+=(-f compose.diarization.yaml)
fi
cleanup() {
  "${compose[@]}" down -v --remove-orphans >/dev/null 2>&1 || true
  docker image rm "$OPENLIFE_BACKEND_IMAGE" "$project-web" >/dev/null 2>&1 || true
  docker image rm "$project-speaker" >/dev/null 2>&1 || true
  rm -rf "$tmp"
}
trap cleanup EXIT
(cd "$tmp" && python3 "$root/scripts/configure.py")
# Copy only model configuration. No real mailbox, database or object store in this deployment.
grep -E '^OPENLIFE_(REMOTE_ASR_|COMPATIBLE_|EMBEDDING_|LLM_|RERANK|PRIVATE_PROVIDER_IPS=)' .env >> "$OPENLIFE_ENV_FILE"
cat >> "$OPENLIFE_ENV_FILE" <<EOF
OPENLIFE_SMTP_HOST=mailpit
OPENLIFE_SMTP_PORT=1025
OPENLIFE_EMAIL_FROM=openlife@example.test
OPENLIFE_PUBLIC_URL=http://127.0.0.1:$OPENLIFE_WEB_PORT
OPENLIFE_TEST_AUTH=false
OPENLIFE_DEPLOYMENT_MODE=${JOURNEY_MODE:-community}
EOF
mkdir -p "$JOURNEY_CERTS"
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=mailpit \
  -addext subjectAltName=DNS:mailpit -keyout "$JOURNEY_CERTS/mail.key" \
  -out "$JOURNEY_CERTS/mail.crt" >/dev/null 2>&1
# The parent tmp directory is private. Non-root containers must be able to
# read the public certificate even when the caller uses umask 077.
chmod 755 "$JOURNEY_CERTS"
chmod 644 "$JOURNEY_CERTS/mail.crt" "$JOURNEY_CERTS/mail.key"
"${compose[@]}" up -d --build --wait --wait-timeout 180
"${compose[@]}" exec -T api python -c 'from openlife.config import settings; from openlife.mail import _connect; _connect(settings()).quit()'
if [[ ${JOURNEY_MODE:-community} = cloud ]]; then
  # Credentials exist only for this disposable stack and never enter a report.
  export JOURNEY_TEST_PASSWORD="A1-$(openssl rand -hex 24)" JOURNEY_OPERATOR_PASSWORD="$(openssl rand -hex 24)"
  "${compose[@]}" exec -T -e JOURNEY_OPERATOR_PASSWORD api python - <<'PY'
import os
from sqlalchemy.orm import Session
from openlife.db import engine
from openlife.auth import passwords
from openlife.models import User
with Session(engine()) as db,db.begin():
    db.add(User(email="operator@journey.example.test",password_hash=passwords.hash(os.environ["JOURNEY_OPERATOR_PASSWORD"]),is_admin=True))
PY
fi
OPENLIFE_E2E_URL="http://127.0.0.1:$OPENLIFE_WEB_PORT" \
OPENLIFE_E2E_MAILBOX="http://127.0.0.1:$JOURNEY_MAIL_PORT" \
  npm --prefix web run smoke -- --output "$tmp/playwright" first-meeting.spec.ts record.spec.ts
if [[ ${JOURNEY_MODE:-community} = cloud ]]; then
  # Content-free usage proof from the disposable cloud, not estimates.
  "${compose[@]}" exec -T db psql -X -U openlife -d openlife -c \
    "SELECT resource,state,sum(amount) AS units,sum(prompt_tokens) AS prompt_tokens,sum(completion_tokens) AS completion_tokens FROM free_usage GROUP BY resource,state ORDER BY resource"
fi
"${compose[@]}" stop web api worker scheduler
OPENLIFE_BACKUP_ROOT="$tmp/backups" bash scripts/backup.sh -p "$project"
bash scripts/test-restore.sh "$tmp"/backups/openlife-*
if [[ ${JOURNEY_MODE:-community} = cloud ]]; then
  "${compose[@]}" up -d --wait --no-deps web api
  python3 - <<'PY'
import json,os,urllib.request,urllib.error
base="http://127.0.0.1:"+os.environ["OPENLIFE_WEB_PORT"]+"/api/v1"
body=json.dumps({"email":"participant@journey.example.test","password":os.environ["JOURNEY_TEST_PASSWORD"]}).encode()
token=json.load(urllib.request.urlopen(urllib.request.Request(base+"/auth/login",body,{"Content-Type":"application/json"})))["access_token"]
headers={"Authorization":"Bearer "+token}
assert urllib.request.urlopen(urllib.request.Request(base+"/auth/account",headers=headers,method="DELETE")).status==204
try: urllib.request.urlopen(urllib.request.Request(base+"/settings/profile",headers=headers))
except urllib.error.HTTPError as error: assert error.code==401
else: raise RuntimeError("session survived account deletion")
print("Verified closed-beta account deletion after backup")
PY
fi
