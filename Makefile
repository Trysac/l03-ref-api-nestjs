# Aforo API in TypeScript + NestJS 11 on Fastify (l03-ref-api-nestjs). Validation targets run scripts/run_ci.py,
# which appends one devlog.v1 line to devlog/ci.jsonl. Ports: 20380 test mode, 20381 non-test probe,
# 20390 local webhook receiver (block 20300-20399, 127.0.0.1 only).
SHELL := /bin/sh
.DEFAULT_GOAL := help
PY ?= python
SPEC_TAG ?= v2.0.0
SPEC_REPO ?= $(if $(wildcard ../r1-aforo-spec/.git),../r1-aforo-spec,https://github.com/Trysac/r1-aforo-spec.git)
TARGET ?= http://127.0.0.1:20380

.PHONY: help setup spec spec-sync build up seed test ci e2e conformance eval load report

help: ## List targets
	@grep -hE '^[a-z-]+:.*?## ' $(MAKEFILE_LIST) | awk 'BEGIN{FS=":.*?## "}{printf "  %-12s %s\n", $$1, $$2}'

setup: spec ## Install npm packages, pin the spec, enable the git hooks
	npm ci --no-audit --no-fund
	git config core.hooksPath .githooks

spec: ## Clone r1-aforo-spec at SPEC_TAG into .aforo-spec (read only) and install the suite
	@if [ ! -d .aforo-spec ]; then git clone --depth 1 --branch $(SPEC_TAG) $(SPEC_REPO) .aforo-spec; fi
	cd .aforo-spec && uv sync --frozen && npm ci --no-audit --no-fund && uv run --frozen python scripts/install_hurl.py

spec-sync: ## Copy the contract files from the pinned spec into resources/contract
	cp .aforo-spec/contract/openapi.yaml .aforo-spec/contract/problems.yaml .aforo-spec/contract/seed/seed-v1.json resources/contract/

build: ## Compile TypeScript to dist/
	npm run build

up: build ## Run locally in test mode on 20380 (in-memory store, fixed clock)
	AFORO_TEST_MODE=true AFORO_CLOCK_FIXED=2027-03-01T12:00:00Z AFORO_PORT=20380 node dist/main.js

seed: ## Reset a running test-mode instance to the seed
	curl -fsS -X POST $(TARGET)/__test__/reset

test: ## Vitest (unit, e2e, Mongo slice) with the coverage gate
	$(PY) scripts/checks.py vitest

ci: ## Full local validation (logs to devlog/ci.jsonl)
	$(PY) scripts/run_ci.py ci

e2e conformance: ## Full conformance profile (300 clients, Schemathesis, Newman)
	$(PY) scripts/run_ci.py e2e

eval: ## Acceptance layer only
	$(PY) scripts/run_ci.py eval

load: ## Race layer only
	$(PY) scripts/run_ci.py load

report: ## Regenerate docs/development-report.md from devlog/
	$(PY) scripts/devlog_report.py
