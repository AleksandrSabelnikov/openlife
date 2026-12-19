#!/usr/bin/env bash
set -euo pipefail
# Include new source files, but never send ignored local configuration or model caches to the scanner.
stage=$(mktemp -d "${TMPDIR:-/tmp}/openlife-secrets.XXXXXXXX")
trap 'rm -rf -- "$stage"' EXIT
git ls-files -z --cached --others --exclude-standard |
  while IFS= read -r -d '' path; do
    if [[ -f "$path" && ! -L "$path" ]]; then printf '%s\0' "$path"; fi
  done | tar --null -T - -cf - | tar -xf - -C "$stage"
if [[ "${OPENLIFE_NO_DOCKER:-0}" == 1 ]]; then
  gitleaks dir "$stage" --redact --no-banner
else
  docker run --rm --network none -v "$stage:/scan:ro" zricethezav/gitleaks:v8.24.3 dir /scan --redact --no-banner
fi
