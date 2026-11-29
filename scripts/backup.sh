#!/usr/bin/env bash
# Cold backup of a running OpenLife Compose stack: PostgreSQL (pg_dump -Fc)
# and the S3 object volume (tar). Restores are documented in docs/backup.md.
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
compose=(docker compose -p "$project" -f compose.yaml)
if ! "${compose[@]}" ps db >/dev/null 2>&1; then
  echo "Compose project '$project' does not look running (docker compose ps db failed)" >&2
  exit 1
fi

ts="$(date +%Y%m%d-%H%M%S)"
dir="$(pwd)/.local/backups/openlife-${ts}"
mkdir -p "$dir"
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
  grep -E '^(OPENLIFE_(WHISPER_MODEL|EMBEDDING_PROVIDER|EMBEDDING_MODEL|EMBEDDING_DIM|LLM_MODE|LLM_MODEL|REMOTE_ASR_URL))=' .env 2>/dev/null || true
} > "$dir/MANIFEST.txt"

# 4. Retention: keep the newest 7 backups.
cd "$(dirname "$dir")"
ls -1dt openlife-* 2>/dev/null | tail -n +8 | while read -r old; do
  echo "Pruning old backup $old"
  rm -rf -- "$old"
done
trap - ERR
echo "Backup complete: $dir ($(du -sh "$dir" | cut -f1))"
