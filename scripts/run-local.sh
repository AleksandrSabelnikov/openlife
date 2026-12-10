#!/usr/bin/env bash
# Локальный запуск OpenLife одной командой, без Docker Compose приложения:
# инфраструктура (если порты свободны) → миграции → api/worker/scheduler/web
# фоновыми процессами с логами в .local/logs.
#
# Использование: bash scripts/run-local.sh {back|front|status|stop}
set -euo pipefail
cd "$(dirname "$0")/.."

cmd=${1:-back}
RUN_DIR=.local/run
LOG_DIR=.local/logs
mkdir -p "$RUN_DIR" "$LOG_DIR"

API_PORT=${OPENLIFE_LOCAL_API_PORT:-8000}
WEB_PORT=${OPENLIFE_LOCAL_WEB_PORT:-5173}
DB_PORT=${OPENLIFE_LOCAL_DB_PORT:-15432}
REDIS_PORT=${OPENLIFE_LOCAL_REDIS_PORT:-16379}
S3_PORT=${OPENLIFE_LOCAL_S3_PORT:-19000}

port_open() {
  python3 - "$1" <<'PY'
import socket, sys
try:
    socket.create_connection(("127.0.0.1", int(sys.argv[1])), timeout=1).close()
    print("1")
except OSError:
    pass
PY
}

wait_http() {
  local url=$1 tries=${2:-90}
  local _
  for _ in $(seq 1 "$tries"); do
    curl -fsS --max-time 2 "$url" >/dev/null 2>&1 && return 0
    sleep 1
  done
  return 1
}

[ -f .env ] || python3 scripts/configure.py
set -a
. ./.env
set +a
# Как в scripts/test-env.sh, плюс публичный адрес локального фронтенда.
export OPENLIFE_INTEGRATION=1
export OPENLIFE_DATABASE_URL="${OPENLIFE_DATABASE_URL/@db:5432/@127.0.0.1:${DB_PORT}}"
export OPENLIFE_REDIS_URL="redis://127.0.0.1:${REDIS_PORT}/0"
export OPENLIFE_S3_ENDPOINT="http://127.0.0.1:${S3_PORT}"
export OPENLIFE_PUBLIC_URL="http://127.0.0.1:${WEB_PORT}"

start_bg() { # name cmd...
  local name=$1
  shift
  local pidfile="$RUN_DIR/$name.pid"
  if [ -f "$pidfile" ] && kill -0 "$(cat "$pidfile" 2>/dev/null)" 2>/dev/null; then
    echo "$name: уже работает (pid $(cat "$pidfile"))."
    return 0
  fi
  echo "$name: запускаю (лог: $LOG_DIR/$name.log)."
  setsid nohup "$@" >>"$LOG_DIR/$name.log" 2>&1 &
  echo $! >"$pidfile"
}

stop_one() {
  local name=$1
  local pidfile="$RUN_DIR/$name.pid"
  [ -f "$pidfile" ] || { echo "$name: не запущен."; return 0; }
  local pid
  pid=$(cat "$pidfile" 2>/dev/null || true)
  if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
    kill -- -"$pid" 2>/dev/null || kill "$pid" 2>/dev/null || true
    sleep 1
    kill -9 -- -"$pid" 2>/dev/null || true
  fi
  rm -f "$pidfile"
  echo "$name: остановлен."
}

ensure_deps() {
  [ -d .venv ] || uv sync --locked
  [ -d web/node_modules ] || (cd web && npm ci)
}

start_infra() {
  local missing=()
  [ -n "$(port_open "$DB_PORT")" ] || missing+=("PostgreSQL:$DB_PORT")
  [ -n "$(port_open "$REDIS_PORT")" ] || missing+=("Redis:$REDIS_PORT")
  [ -n "$(port_open "$S3_PORT")" ] || missing+=("S3:$S3_PORT")
  if [ ${#missing[@]} -eq 0 ]; then
    echo "Инфраструктура уже работает: порты $DB_PORT/$REDIS_PORT/$S3_PORT."
    return 0
  fi
  if command -v docker >/dev/null 2>&1; then
    echo "Запускаю ${missing[*]} (только инфраструктура, без приложения)..."
    bash scripts/infra-local.sh up
  else
    echo "Не работают: ${missing[*]}, и docker недоступен." >&2
    echo "Запустите PostgreSQL, Redis и S3 (minio) на портах $DB_PORT/$REDIS_PORT/$S3_PORT вручную." >&2
    exit 1
  fi
}

migrate_now() {
  echo "Миграции: alembic upgrade head + инициализация хранилища."
  uv run alembic upgrade head
  uv run python -m openlife.storage
}

start_web() {
  if [ -n "$(port_open "$WEB_PORT")" ]; then
    echo "web: уже запущен (порт $WEB_PORT)."
    return 0
  fi
  # Сторонний dev-сервер этого же приложения уступает место make-процессу.
  if systemctl --user is-active openlife-web-dev >/dev/null 2>&1; then
    echo "web: останавливаю systemd openlife-web-dev, чтобы управлять портом $WEB_PORT через make."
    systemctl --user stop openlife-web-dev
  fi
  echo "web: запускаю (лог: $LOG_DIR/web.log)."
  local root
  root=$(pwd)
  setsid nohup bash -c "cd '$root/web' && exec env OPENLIFE_DEV_API='http://127.0.0.1:${API_PORT}' npm run dev -- --host 127.0.0.1 --port '${WEB_PORT}' --strictPort" \
      >>"$LOG_DIR/web.log" 2>&1 &
  echo $! >"$RUN_DIR/web.pid"
}

case "$cmd" in
  back)
    ensure_deps
    start_infra
    migrate_now
    start_bg api uv run uvicorn openlife.api:app --host 127.0.0.1 --port "$API_PORT" --reload
    start_bg worker uv run dramatiq openlife.worker --processes 2 --threads 1
    start_bg scheduler uv run python -m openlife.scheduler
    if wait_http "http://127.0.0.1:${API_PORT}/readyz"; then
      echo "api: ready."
    else
      echo "api: не ответил за 90 с — смотрите $LOG_DIR/api.log." >&2
      exit 1
    fi
    start_web
    echo
    echo "Готово."
    echo "  Кабинет:     http://127.0.0.1:${WEB_PORT}/app"
    echo "  API:          http://127.0.0.1:${API_PORT}/readyz"
    echo "  Логи:         $LOG_DIR"
    echo "  Остановка:    make stop"
    ;;
  front)
    ensure_deps
    start_web
    echo "Кабинет: http://127.0.0.1:${WEB_PORT}/app (API: http://127.0.0.1:${API_PORT})."
    ;;
  status)
    local_note="Процессы (pid из $RUN_DIR):"
    echo "$local_note"
    for name in api worker scheduler web; do
      pidfile="$RUN_DIR/$name.pid"
      if [ -f "$pidfile" ] && kill -0 "$(cat "$pidfile" 2>/dev/null)" 2>/dev/null; then
        echo "  $name: работает (pid $(cat "$pidfile"))."
      else
        echo "  $name: не запущен."
      fi
    done
    echo "API: $(curl -fsS --max-time 3 "http://127.0.0.1:${API_PORT}/readyz" 2>/dev/null || echo 'не отвечает')"
    ;;
  stop)
    for name in web scheduler worker api; do
      stop_one "$name"
    done
    echo "Infra остаётся. Остановить её: make infra-down"
    ;;
  *)
    echo "Использование: $0 {back|front|status|stop}" >&2
    exit 1
    ;;
esac
