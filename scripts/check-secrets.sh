#!/usr/bin/env bash
set -euo pipefail
# Include new source files, but never send ignored local configuration or model caches to the scanner.
stage=$(mktemp -d "${TMPDIR:-/tmp}/openlife-secrets.XXXXXXXX")
trap 'rm -rf -- "$stage"' EXIT
git ls-files -z --cached --others --exclude-standard | tar --null -T - -cf - | tar -xf - -C "$stage"
docker run --rm --network none -v "$stage:/scan:ro" zricethezav/gitleaks:v8.24.3 dir /scan --redact --no-banner
