#!/usr/bin/env bash
# Shared local/GitHub quality gate. Prepare dependencies with uv sync --locked and npm --prefix web ci.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
uv run --locked ruff check .
uv run --locked ruff format --check .
uv run --locked pytest -m 'not integration and not real_ai'
bash scripts/check-secrets.sh
npm --prefix web run build
npm --prefix web test
