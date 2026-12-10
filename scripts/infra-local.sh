#!/usr/bin/env bash
# Поднимает/останавливает локальную инфраструктуру (PostgreSQL, Redis, S3)
# на 127.0.0.1 для запуска OpenLife без Docker Compose.
set -euo pipefail
cd "$(dirname "$0")/.."

set -a
. ./.env
set +a

COMPOSE_PROJECT=openlife-local
PORTS=(
  "127.0.0.1:15432:5432"
  "127.0.0.1:16379:6379"
  "127.0.0.1:19000:9000"
)

compose() {
  docker compose -p "$COMPOSE_PROJECT" -f - "$@"
}

# Инлайн-Compose-файл с подстановкой из .env.
render() {
  cat <<EOF
services:
  postgres:
    image: pgvector/pgvector:pg16
    environment:
      POSTGRES_DB: openlife
      POSTGRES_USER: openlife
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD}
    ports: ["${PORTS[0]}"]
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U openlife -d openlife"]
      interval: 3s
      timeout: 3s
      retries: 30
  redis:
    image: redis:7.2-alpine
    ports: ["${PORTS[1]}"]
    healthcheck:
      test: ["CMD", "redis-cli", "ping"]
      interval: 3s
      timeout: 3s
      retries: 30
  s3:
    image: chrislusf/seaweedfs:4.13
    command: ["mini", "-dir=/data", "-s3.port=9000"]
    environment:
      AWS_ACCESS_KEY_ID: ${OPENLIFE_S3_ACCESS_KEY}
      AWS_SECRET_ACCESS_KEY: ${OPENLIFE_S3_SECRET_KEY}
    ports: ["${PORTS[2]}"]
    healthcheck:
      test: ["CMD-SHELL", "nc -z 127.0.0.1 9000"]
      interval: 3s
      timeout: 3s
      retries: 30
EOF
}

case "${1:-}" in
  up)
    if ! command -v docker >/dev/null 2>&1; then
      echo "Docker не найден. Запустите PostgreSQL, Redis и S3 вручную на портах:"
      echo "  ${PORTS[*]}"
      exit 1
    fi
    render | compose up -d --wait
    echo "Infra поднята: PostgreSQL :15432, Redis :16379, S3 :19000"
    ;;
  down)
    if command -v docker >/dev/null 2>&1; then
      render | compose down 2>/dev/null || true
      echo "Infra остановлена."
    fi
    ;;
  *)
    echo "Использование: $0 {up|down}" >&2
    exit 1
    ;;
esac
