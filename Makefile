# OpenLife — запуск без Docker
#
# Все модели (ASR, эмбеддинги, LLM, реранкер) живут на серверах и подключаются
# по Tailnet; локально ничего не скачивается. Этот Makefile поднимает только
# инфраструктуру (PostgreSQL, Redis, S3) и бэкенд-процессы напрямую через uv,
# без Docker.
#
# Требования: Python 3.12, uv, системный FFmpeg, доступ к серверам с моделями.

SHELL := /bin/bash
.PHONY: help back front status stop setup config dev migrate worker scheduler web all up down test lint

help:
	@echo "Цели:"
	@echo "  make back      — один шаг: infra + миграции + api/worker/scheduler + web в фоне"
	@echo "  make front     — только фронт (Vite dev-server в фоне)"
	@echo "  make status    — что запущено локально"
	@echo "  make stop      — остановить локальные api/worker/scheduler/web"
	@echo "  make setup     — uv sync (зависимости Python + web)"
	@echo "  make config    — python3 scripts/configure.py (если .env ещё нет)"
	@echo "  make dev       — поднимает всё: infra + migrate + api + worker + scheduler + web"
	@echo "  make api       — только API (uvicorn)"
	@echo "  make worker    — только worker (dramatiq)"
	@echo "  make scheduler — только scheduler"
	@echo "  make web       — только фронт (Vite dev-server)"
	@echo "  make migrate   — alembic upgrade head + storage init"
	@echo "  make infra-up  — поднимает PostgreSQL, Redis, S3 (Docker, если есть; иначе — см. README)"
	@echo "  make infra-down"
	@echo "  make test      — unit-тесты (pytest, без интеграции)"
	@echo "  make lint      — ruff"

# ---- Зависимости ----------------------------------------------------------

setup:
	uv sync --locked
	[ -d web/node_modules ] || (cd web && npm ci)

config:
	@test -f .env || python3 scripts/configure.py

# ---- Инфраструктура (PostgreSQL/Redis/S3) ---------------------------------
# По умолчанию берём из .env; для локального запуска без compose открываем
# порты на 127.0.0.1. Если Docker доступен — поднимаем контейнеры; иначе —
# ожидаем, что PostgreSQL/Redis/S3 уже запущены (например, локально или в Docker).

INFRA_COMPOSE := docker compose -p openlife-local -f -

infra-up:
	@bash scripts/infra-local.sh up

infra-down:
	@bash scripts/infra-local.sh down

# ---- Миграции -------------------------------------------------------------

migrate:
	bash scripts/test-env.sh uv run alembic upgrade head
	bash scripts/test-env.sh uv run python -m openlife.storage

# ---- Процессы бэкенда -----------------------------------------------------

api:
	bash scripts/test-env.sh uv run uvicorn openlife.api:app --host 127.0.0.1 --port 8000 --reload

worker:
	bash scripts/test-env.sh uv run dramatiq openlife.worker --processes 2 --threads 1

scheduler:
	bash scripts/test-env.sh uv run python -m openlife.scheduler

# ---- Фронт ----------------------------------------------------------------

web:
	cd web && npm run dev

# ---- Один шаг без Docker Compose приложения ------------------------------

back:
	@bash scripts/run-local.sh back

front:
	@bash scripts/run-local.sh front

status:
	@bash scripts/run-local.sh status

stop:
	@bash scripts/run-local.sh stop

# ---- Всё сразу ------------------------------------------------------------

dev: setup config
	@echo "== Поднимаю инфраструктуру =="; $(MAKE) --no-print-directory infra-up
	@echo "== Миграции =="; $(MAKE) --no-print-directory migrate
	@echo "== Запускаю API, worker, scheduler, web (4 терминала) =="
	@echo "  Ctrl+C в любом окне остановит всё."
	@trap 'kill 0' INT TERM; \
	  $(MAKE) --no-print-directory api & \
	  $(MAKE) --no-print-directory worker & \
	  $(MAKE) --no-print-directory scheduler & \
	  $(MAKE) --no-print-directory web & \
	  wait

# ---- Проверки -------------------------------------------------------------

test:
	uv run pytest -m 'not integration and not real_ai'

lint:
	uv run ruff check .
