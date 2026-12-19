VENV     := backend/.venv
PY       := $(VENV)/bin/python
PIP      := $(VENV)/bin/pip

.DEFAULT_GOAL := help
.PHONY: help setup env backend-setup frontend-setup backend frontend dev test lint build clean

help: ## Show targets
	@grep -E '^[a-zA-Z_-]+:.*## ' $(MAKEFILE_LIST) | awk -F':.*## ' '{printf "  %-16s %s\n", $$1, $$2}'

setup: env backend-setup frontend-setup ## Install everything

env: ## Create .env from .env.example if missing
	@test -f .env || (cp .env.example .env && echo "Created .env - fill in Azure values")

backend-setup: ## Create venv and install backend deps
	@test -d $(VENV) || python3 -m venv $(VENV)
	$(PIP) install -r backend/requirements.txt

frontend-setup: ## Install frontend deps
	cd frontend && npm install

backend: ## Run API on :8000 (reload)
	cd backend && .venv/bin/uvicorn app.main:app --reload --port 8000

frontend: ## Run UI on :5173
	cd frontend && npm run dev

dev: ## Run backend + frontend together
	$(MAKE) -j2 backend frontend

test: ## Run backend tests
	cd backend && .venv/bin/python -m pytest

lint: ## Lint frontend
	cd frontend && npm run lint

build: ## Build frontend
	cd frontend && npm run build

clean: ## Remove caches and build output
	rm -rf frontend/dist backend/.pytest_cache
	find backend -name __pycache__ -type d -prune -exec rm -rf {} +
