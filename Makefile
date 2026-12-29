# Emberline task runner. The host only needs Docker (+ make).
DEV  := docker compose -f compose.dev.yaml
PROD := docker compose
E2E_OUT ?= e2e-results
E2E_PROJECT ?= emberline-e2e
# Image tag of the e2e stack: another tag keeps parallel runs on one engine apart.
E2E_TAG ?= e2e
export EMBERLINE_E2E_TAG := $(E2E_TAG)
E2E  := docker compose -p $(E2E_PROJECT) -f compose.yaml -f e2e/compose.e2e.yaml
RUN  := $(DEV) run --rm tools

.DEFAULT_GOAL := help
.PHONY: help dev dev-down install lock shell test lint typecheck build format check attach db-generate ci helm supply-chain tools tools-update e2e backup reset-password e2e-upgrade up upgrade down logs upgrade-core claude-login clean

help: ## List targets
	@grep -E '^[a-z-]+:.*## ' $(MAKEFILE_LIST) | awk 'BEGIN{FS=":.*## "}{printf "  \033[36m%-14s\033[0m %s\n",$$1,$$2}'

# --- development -----------------------------------------------------------

dev: ## Start ptyd + core + web dev servers (http://localhost:5173)
	$(DEV) up --build ptyd core web

dev-down: ## Stop dev servers
	$(DEV) down

install: ## Install deps from the lockfile into the dev volumes
	$(DEV) run --rm install

lock: ## Update pnpm-lock.yaml after editing a package.json
	$(DEV) run --rm install pnpm install --no-frozen-lockfile

shell: ## Shell inside the dev toolbox
	$(RUN) bash

test lint typecheck build format: ## Run the pnpm script of the same name
	$(RUN) pnpm $@

check: ## format check + lint + typecheck + test + build
	$(RUN) sh -c "pnpm format:check && pnpm lint && pnpm typecheck && pnpm test && pnpm build"

db-generate: ## Generate a Drizzle migration after editing apps/core/src/db/schema.ts
	$(RUN) pnpm --filter @emberline/core db:generate

attach: ## Interactive shell inside the dev ptyd (Ctrl-] detaches)
	$(DEV) exec ptyd pnpm --filter @emberline/ptyd attach

ci: ## CI gate: lint/typecheck/test inside an image build
	docker build --target check -t emberline/check:local .

helm: ## Lint the Helm chart and render it with everything turned on
	docker run --rm -v "$$PWD/deploy/helm/emberline:/chart:ro" alpine/helm:4.3.3 lint --strict /chart
	docker run --rm -v "$$PWD/deploy/helm/emberline:/chart:ro" alpine/helm:4.3.3 template emberline /chart \
	  --set docker.enabled=true,previews.type=NodePort,ingress.enabled=true,ingress.host=emberline.example.com,ingress.tlsSecret=tls \
	  --set 'httpRoute.enabled=true,httpRoute.parentRefs[0].name=gateway,httpRoute.hostnames[0]=emberline.example.com' >/dev/null

supply-chain: ## Release gate: allowed install scripts + pnpm audit --prod (high) and --dev (critical) against scripts/supply-chain/audit-allowlist.json
	$(RUN) pnpm supply-chain

tools: ## Before a release: list the pinned tools that have a newer stable version
	$(RUN) pnpm tools

tools-update: ## Write those versions, with the sha256 of each download
	$(RUN) pnpm tools update

e2e: ## End-to-end smoke test, the Playwright ticket-to-merge suite (traces in $(E2E_OUT)/ on failure), then the isolation suite (e2e/isolation.sh, last: its probes come and go on the network), on an isolated core + runner + ops stack (port 7498, removed afterwards)
	@set -e; ws=$$(mktemp -d); chmod 777 $$ws; \
	export EMBERLINE_WORKSPACES_HOST_DIR=$$ws; \
	if [ -z "$(E2E_PREBUILT)" ]; then \
	  docker build -q --target core -t emberline/core:$(E2E_TAG) . >/dev/null; \
	  docker build -q --target runner -t emberline/runner:$(E2E_TAG) . >/dev/null; \
	fi; \
	$(E2E) create >/dev/null && docker run --rm --user root -v "$$PWD/e2e:/e2e:ro" -v $$ws:/workspaces \
	  -v $(E2E_PROJECT)_ptyd-socket:/run/emberline -v $(E2E_PROJECT)_runner-logs:/var/log/emberline \
	  -v $(E2E_PROJECT)_runner-home:/home/node -v $(E2E_PROJECT)_runner-tools:/opt/ai-tools \
	  emberline/runner:$(E2E_TAG) /e2e/seed-0.6-volumes.sh || { $(E2E) down -v >/dev/null 2>&1; exit 1; }; \
	$(E2E) up -d --wait; \
	mkdir -p "$(E2E_OUT)"; chmod 777 "$(E2E_OUT)"; status=0; \
	docker run --rm --network $(E2E_PROJECT)_default -v "$$PWD/e2e:/e2e:ro" emberline/core:$(E2E_TAG) \
	  node /e2e/smoke.mjs http://core:7420 || status=$$?; \
	[ $$status -ne 0 ] || docker run --rm --user node --network $(E2E_PROJECT)_default -v "$$PWD/e2e:/e2e:ro" \
	  -v "$$PWD/$(E2E_OUT):/out" -e E2E_OUT=/out emberline/runner:$(E2E_TAG) \
	  node /e2e/ui/run.mjs http://core:7420 || status=$$?; \
	[ $$status -ne 0 ] || e2e/isolation.sh "$(E2E_PROJECT)" "$(E2E_TAG)" || status=$$?; \
	[ $$status -eq 0 ] || $(E2E) logs --tail 80; \
	$(E2E) down -v >/dev/null 2>&1; rm -rf $$ws 2>/dev/null || true; exit $$status

e2e-upgrade: ## Upgrade paths: 0.5/0.6/0.7/0.16 data volumes to the current images (snapshot, rows, secrets, ops banner, rollback drill); needs the release tags
	@set -e; \
	if [ -z "$(E2E_PREBUILT)" ]; then \
	  docker build -q --target core -t emberline/core:$(E2E_TAG) . >/dev/null; \
	  docker build -q --target runner -t emberline/runner:$(E2E_TAG) . >/dev/null; \
	fi; \
	e2e/upgrade-paths.sh

# --- production stack ------------------------------------------------------

up: ## Build and start core + runner + ops + the Docker engine (off with EMBERLINE_DOCKER_ENGINE=0 in .env)
	$(PROD) up -d --build

upgrade: ## Like `up`, with the newest base images (Node.js LTS, Ubuntu) and Docker engine; restarts the runner, so stops running agents
	$(PROD) build --pull
	@$(PROD) config | grep -qE 'replicas: "?0"?$$' || $(PROD) pull docker
	$(PROD) up -d

down: ## Stop core + runner + ops + the Docker engine
	$(PROD) down

logs: ## Follow logs
	$(PROD) logs -f

upgrade-core: ## Rebuild/restart core only (and create a missing Docker engine); agents keep running. Not enough when the release notes say so (0.6.1 and 0.7.0 do): use `make up`
	@[ -n "$$($(PROD) ps -aq docker)" ] || $(PROD) up -d --no-deps docker
	$(PROD) up -d --build --no-deps core

reset-password: ## Forgot the admin password: clear it, then open Emberline and choose a new one
	$(PROD) exec -T core node dist/reset-password.js
	$(PROD) up -d --no-deps --force-recreate core

backup: ## Consistent SQLite snapshot (VACUUM INTO) in the data volume, copied to ./backups/
	@set -e; file=$$($(PROD) exec -T core node dist/backup.js); \
	mkdir -p backups; $(PROD) cp "core:$$file" "backups/$$(basename $$file)"; \
	echo "backup: backups/$$(basename $$file) (also kept in the data volume)"

claude-login: ## One-time `claude login` inside the runner (Anthropic OAuth credentials)
	$(PROD) exec -u node runner claude login

agy-login: ## Interactive Antigravity / Google OAuth login (`agy login`) inside the runner
	$(PROD) exec -u node runner agy login

codex-login: ## OpenAI ChatGPT/Codex login with a device code (`codex login --device-auth`) inside the runner
	$(PROD) exec -u node runner codex login --device-auth

copilot-login: ## GitHub Copilot CLI login with a device code (`copilot login --device-code`) inside the runner
	$(PROD) exec -u node runner copilot login --device-code

clean: ## Remove dev containers and volumes (node_modules, pnpm store)
	$(DEV) down -v --remove-orphans
