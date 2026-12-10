# OpenLife Mobile — dev-стек: быстрый подъём и остановка.
#
#   make up       — infra + API(:8000) + mobile-API(:8010) + worker (фон)
#                   + Metro в форграунде (Ctrl+C — только Metro)
#   make backend  — то же самое, но без Metro (в фоне)
#   make metro    — только Metro в форграунде (QR + [boot]-логи)
#   make down     — остановить всё, что подняли, + infra
#   make status   — что живёт
#   make logs     — tail логов бэкенда; make logs F=api8010 — один файл
#
# PID и логи: <root>/.local/mobile-dev/ (вне git).
# Docker должен быть запущен (Docker Desktop / WSL-интеграция), иначе
# make up прервётся на шаге infra.

.PHONY: up backend metro down status logs help

help: ## список целей
	@grep -E '^[a-zA-Z_-]+:.*?## ' $(MAKEFILE_LIST) \
		| awk 'BEGIN {FS = ":.*?## "}; {printf "  make %-8s %s\n", $$1, $$2}'

up: ## полный подъём + Metro (форграунд)
	bash scripts/mobile-dev.sh up

backend: ## infra + API + worker в фоне, без Metro
	bash scripts/mobile-dev.sh backend

metro: ## только Metro (QR + логи [boot])
	npx expo start --go --tunnel

down: ## остановить бэкенд + infra
	bash scripts/mobile-dev.sh down

status: ## статус стека
	bash scripts/mobile-dev.sh status

logs: ## логи бэкенда (F=api8000|api8010|worker)
	bash scripts/mobile-dev.sh logs $(F)
