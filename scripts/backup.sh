#!/usr/bin/env bash
# Cold backup of a running OpenLife Compose stack: PostgreSQL (pg_dump -Fc)
# and the S3 object volume (tar). Stop application writers first; see deploy/README.md.
#
# Usage:
#   bash scripts/backup.sh                  # project name = current directory
#   bash scripts/backup.sh -p other-project # explicit Compose project
set -euo pipefail

project=""
while [[ $# -gt 0 ]]; do
  case "$1" in
  -p) project="${2:?-p requires a project name}"; shift 2 ;;
  -h) grep '^# ' "$0" | sed 's/^# //'; exit 0 ;;
  *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done
[[ -n "$project" ]] || project="$(basename "$(pwd)")"

command -v docker >/dev/null || { echo "docker is required" >&2; exit 1; }
compose=(docker compose -p "$project" --env-file "${OPENLIFE_ENV_FILE:-.env}" -f compose.yaml)
if ! "${compose[@]}" ps db >/dev/null 2>&1; then
  echo "Compose project '$project' does not look running (docker compose ps db failed)" >&2
  exit 1
fi

ts="$(date +%Y%m%d-%H%M%S)"
umask 077
dir="${OPENLIFE_BACKUP_ROOT:-$(pwd)/.local/backups}/openlife-${ts}"
mkdir -p "$(dirname "$dir")"
mkdir "$dir" # never reuse or remove a backup made by a parallel invocation
trap 'rm -rf "$dir"' ERR

# 1. PostgreSQL dump (custom format: compresses, allows selective restore).
echo "Backing up PostgreSQL -> $dir/openlife.dump"
"${compose[@]}" exec -T db pg_dump -U openlife -Fc -d openlife > "$dir/openlife.dump"

# 2. S3 object volume (seaweedfs mini stores everything under /data).
echo "Backing up S3 objects -> $dir/objects.tar"
"${compose[@]}" exec -T s3 tar -C /data -cf - . | tee "$dir/objects.tar" >/dev/null

# 3. Configuration manifest (without secret values): which settings the
#    dump was taken under, so a restore can be compared against .env.
{
  echo "project: $project"
  echo "host: $(hostname)"
  echo "datetime: $(date -Is)"
  echo "git: $(git -C "$(pwd)" rev-parse --short HEAD 2>/dev/null || echo unknown)"
  grep -E '^(OPENLIFE_(WHISPER_MODEL|EMBEDDING_PROVIDER|EMBEDDING_MODEL|EMBEDDING_DIM|LLM_MODE|LLM_MODEL|REMOTE_ASR_URL))=' "${OPENLIFE_ENV_FILE:-.env}" 2>/dev/null || true
} > "$dir/MANIFEST.txt"

# 4. Retention: keep the newest 7 backups.
cd "$(dirname "$dir")"
python3 - "$project" <<'PY'
import re, shutil, sys
from pathlib import Path
backups = []
for p in Path.cwd().iterdir():
    if p.is_symlink() or not p.is_dir() or not re.fullmatch(r"openlife-\d{8}-\d{6}",p.name):
        continue
    files = [p/n for n in ("MANIFEST.txt","openlife.dump","objects.tar")]
    if all(f.is_file() and not f.is_symlink() for f in files) and files[0].read_text().splitlines()[:1]==["project: "+sys.argv[1]]:
        backups.append(p)
for old in sorted(backups,reverse=True)[7:]:
    print("Pruning old backup",old.name)
    shutil.rmtree(old)
PY
trap - ERR
echo "Backup complete: $dir ($(du -sh "$dir" | cut -f1))"
