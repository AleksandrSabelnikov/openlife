#!/usr/bin/env bash
# OpenLife — API для телефона (mobile dev).
#
# Поднимает uvicorn на 0.0.0.0:8010 поверх того же окружения, что и
# scripts/test-env.sh (PostgreSQL/Redis/S3 на 127.0.0.1). Обработка
# записей идёт штатным worker'ом (`make worker`) — этот скрипт не
# запускает worker и не трогает уже работающий API на 127.0.0.1:8000.
#
# На телефоне (Expo Go / dev build) EXPO_PUBLIC_API_URL указать:
#   Wi-Fi той же сети:  http://192.168.244.187:8010
#   Tailscale:          http://100.102.85.119:8010
#
# Использование:
#   bash scripts/mobile-api.sh          # 0.0.0.0:8010
#   OPENLIFE_MOBILE_PORT=8011 bash scripts/mobile-api.sh
set -euo pipefail

cd "$(dirname "$0")/.."
PORT="${OPENLIFE_MOBILE_PORT:-8010}"

echo "== OpenLife mobile API =="
echo "   http://0.0.0.0:${PORT}"
echo "   Телефон (Wi-Fi):     http://192.168.244.187:${PORT}"
echo "   Телефон (Tailscale): http://100.102.85.119:${PORT}"
echo "   Обработка — штатный worker: make worker"
echo

bash scripts/test-env.sh uv run uvicorn openlife.api:app --host 0.0.0.0 --port "${PORT}"
