.DEFAULT_GOAL := help

COMPOSE ?= docker compose
GO ?= go
NPM ?= npm
SERVICE ?=

.PHONY: help setup up down restart ps logs config build lint test check

help:
	$(info make setup                create .env and install frontend dependencies)
	$(info make up                   build and start the Compose stack)
	$(info make down                 stop the Compose stack)
	$(info make restart              restart running services)
	$(info make ps                   show service status)
	$(info make logs SERVICE=api     follow logs for one service)
	$(info make backup               create a PostgreSQL dump in MinIO)
	$(info make config               validate the Compose configuration)
	$(info make build                build the Compose images)
	$(info make lint                 run Go vet and frontend lint)
	$(info make test                 run Go tests)
	$(info make test-schema          test migrations and concurrent writes in Docker)
	$(info make check                run local checks and builds)
	@:

.env:
	cp .env.example .env

setup: .env
	$(NPM) --prefix web ci

up: .env
	$(COMPOSE) up --build --detach --wait

down: .env
	$(COMPOSE) down

restart: .env
	$(COMPOSE) restart $(SERVICE)

ps: .env
	$(COMPOSE) ps

logs: .env
	$(COMPOSE) logs --tail=100 --follow $(SERVICE)

config: .env
	$(COMPOSE) config --quiet

build: .env
	$(COMPOSE) build

lint:
	cd api && $(GO) vet ./...
	$(NPM) --prefix web run lint -- --max-warnings=0

test:
	cd api && $(GO) test ./...

check: config lint test
	$(NPM) --prefix web run build

.PHONY: backup
backup: .env
	$(COMPOSE) run --rm --no-deps backup once

.PHONY: test-schema
test-schema:
	bash api/tests/schema.sh
