#!/usr/bin/env bash
# OpenLife Mobile — dev-стек одним движением (mobile/Makefile).
#
#   up      — infra + API(:8000) + mobile-API(:8010) + worker в фоне,
#             затем Metro в форграунде (Ctrl+C остановит только Metro)
#   backend — то же, что up, но без Metro (всё в фоне)
#   down    — остановить только свои процессы и контейнеры, не удаляя данные
#   status  — что живёт
#   logs    — tail логов (F=api8000|api8010|worker | все)
#
# PID и логи: <root>/.local/mobile-dev/ (вне git).
# Чужие процессы не трогаются: down убивает только PID из наших файлов.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"   # .../openlife/mobile/scripts
cd "$SCRIPT_DIR/.."                            # .../openlife/mobile
ROOT="$(cd .. && pwd)"                         # .../openlife
DEV="$ROOT/.local/mobile-dev"
RUN="$DEV/run"
LOGS="$DEV/logs"
mkdir -p "$RUN" "$LOGS"

API_PORT="${OPENLIFE_MOBILE_PORT:-8010}"
[[ "$API_PORT" =~ ^[1-9][0-9]{0,4}$ ]] && (( API_PORT <= 65535 && API_PORT != 8000 )) || {
  echo "OPENLIFE_MOBILE_PORT: ожидается порт от 1 до 65535, кроме 8000." >&2
  exit 1
}

port_open() {
  ss -H -tln "sport = :$1" | grep -q .
}
http_ok() {
  [[ "$(curl --noproxy '*' -fsS -m 3 -o /dev/null -w '%{http_code}' "http://127.0.0.1:$1/readyz" 2>/dev/null)" == 200 ]]
}
proc_stamp() {
  local stat
  IFS= read -r stat < "/proc/$1/stat" || return 1
  stat=${stat##*) }
  awk '$1 != "Z" {print $20}' <<<"$stat"
}
pid_alive() {
  local pid stamp
  [[ -f "$RUN/$1.pid" ]] && read -r pid stamp < "$RUN/$1.pid" &&
    [[ "$pid" =~ ^[1-9][0-9]*$ && -n "$stamp" ]] &&
    [[ "$(proc_stamp "$pid" 2>/dev/null)" == "$stamp" ]]
}

start_bg() { # name cmd...
  local name="$1"; shift
  if pid_alive "$name"; then
    echo "  $name — уже работает"
    return 0
  fi
  (cd "$ROOT" && exec nohup "$@" </dev/null) >>"$LOGS/$name.log" 2>&1 &
  local pid=$! stamp
  stamp="$(proc_stamp "$pid")"
  printf '%s %s\n' "$pid" "$stamp" > "$RUN/$name.pid"
  echo "  $name — запущен (pid $pid)"
}

stop_bg() {
  local name="$1" f="$RUN/$1.pid" pid
  if pid_alive "$name"; then
    read -r pid _ < "$f"
    kill "$pid" 2>/dev/null || return 1
    for ((i = 0; i < 100; i++)); do
      pid_alive "$name" || break
      sleep 0.1
    done
    if pid_alive "$name"; then
      echo "  $name — ещё завершается; повторите make down." >&2
      return 1
    fi
    echo "  $name — остановлен"
  else
    echo "  $name — не запущен"
  fi
  rm -f "$f"
}

wait_healthy() { # port name
  local port="$1" name="$2" deadline=$((SECONDS + 60))
  while (( SECONDS < deadline )); do
    if http_ok "$port"; then
      echo "  $name — готов (readyz 200)"
      return 0
    fi
    pid_alive "$name" || break
    sleep 1
  done
  echo "  $name — не готов (лог: $LOGS/$name.log)" >&2
  return 1
}

stack_backend() {
  echo "== OpenLife mobile dev =="

  # 1. Инфраструктура (PostgreSQL/Redis/S3)
  if port_open 15432 && port_open 16379 && port_open 19000; then
    echo "  infra — порты уже слушают; готовность проверит /readyz"
  else
    local before after
    if ! before="$(docker ps -q --no-trunc --filter label=com.docker.compose.project=openlife-local)"; then
      echo "Запустите Docker Desktop и включите интеграцию этого WSL-дистрибутива." >&2
      return 1
    fi
    if [[ -n "$before" ]] || port_open 15432 || port_open 16379 || port_open 19000; then
      echo "Инфраструктура запущена частично. Проверьте контейнеры и порты перед повтором." >&2
      return 1
    fi
    local infra_result=0
    bash "$ROOT/scripts/infra-local.sh" up || infra_result=$?
    after="$(docker ps -q --no-trunc --filter label=com.docker.compose.project=openlife-local)"
    printf '%s\n' "$after" > "$RUN/infra.ids"
    (( infra_result == 0 )) || return "$infra_result"
  fi

  if ! http_ok 8000 && ! http_ok "$API_PORT"; then
    make -C "$ROOT" --no-print-directory migrate
  fi

  # 2. Штатный API (:8000, 127.0.0.1)
  if http_ok 8000; then
    echo "  api8000 — уже работает"
  elif ! pid_alive api8000; then
    if port_open 8000; then echo 'Порт 8000 занят, /readyz не отвечает 200.' >&2; return 1; fi
    start_bg api8000 bash scripts/test-env.sh uv run uvicorn openlife.api:app --host 127.0.0.1 --port 8000
  fi

  # 3. Mobile API (:8010, 0.0.0.0 — для телефона)
  if http_ok "$API_PORT"; then
    echo "  api$API_PORT — уже работает"
  elif ! pid_alive "api$API_PORT"; then
    if port_open "$API_PORT"; then echo "Порт $API_PORT занят, /readyz не отвечает 200." >&2; return 1; fi
    start_bg "api$API_PORT" bash scripts/test-env.sh uv run uvicorn openlife.api:app --host 0.0.0.0 --port "$API_PORT"
  fi

  wait_healthy 8000 api8000
  wait_healthy "$API_PORT" "api$API_PORT"
  # 4. Worker (обработка записей)
  if pid_alive worker; then
    echo "  worker — уже работает"
  else
    start_bg worker bash scripts/test-env.sh uv run dramatiq openlife.worker --processes 2 --threads 1
  fi

  echo
  echo "Телефон: EXPO_PUBLIC_API_URL=http://100.102.85.119:$API_PORT (Tailscale)"
  echo "        или http://192.168.244.187:$API_PORT (Wi-Fi)"
  echo "Остановить бэкенд: make down"
}

cmd_backend() {
  stack_backend
}

cmd_up() {
  stack_backend
  echo
  # 6. Metro — форграунд (QR + hot reload + [boot]-логи)
  exec npx expo start --go --tunnel
}

cmd_down() {
  echo "== Останавливаю mobile dev-стек =="
  stop_bg worker
  local file id running
  for file in "$RUN"/api*.pid; do
    [[ -f "$file" ]] || continue
    stop_bg "$(basename "$file" .pid)"
  done
  if [[ -s "$RUN/infra.ids" ]]; then
    running="$(docker ps -q --no-trunc --filter label=com.docker.compose.project=openlife-local)"
    while IFS= read -r id; do
      if [[ "$id" =~ ^[a-f0-9]{64}$ ]] && grep -Fxq "$id" <<<"$running"; then
        docker stop "$id"
      fi
    done < "$RUN/infra.ids"
    rm -f "$RUN/infra.ids"
  fi
  echo "Готово."
}

cmd_status() {
  echo "== Статус =="
  local n
  for n in api8000 "api$API_PORT" worker; do
    if pid_alive "$n"; then
      echo "  $n — запущен этим скриптом (лог $LOGS/$n.log)"
    else
      echo "  $n — остановлен"
    fi
  done
  for p in 15432 16379 19000; do
    port_open "$p" && echo "  :$p — OPEN" || echo "  :$p — closed"
  done
}

cmd_logs() {
  local f="${1:-}"
  if [ -n "$f" ]; then
    exec tail -n 50 -f "$LOGS/$f.log"
  fi
  exec tail -n 20 -f "$LOGS/api8000.log" "$LOGS/api$API_PORT.log" "$LOGS/worker.log"
}

case "${1:-}" in
  up) cmd_up ;;
  backend) cmd_backend ;;
  down) cmd_down ;;
  status) cmd_status ;;
  logs) shift || true; cmd_logs "${1:-}" ;;
  *) echo "Использование: $0 {up|backend|down|status|logs [api8000|api$API_PORT|worker]}" >&2; exit 1 ;;
esac
