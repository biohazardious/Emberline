# Emberline — Project Blueprint (`PROJECT.md`)

> **Application Type:** Multi-Agent Platform (self-hosted web app + PTY daemon)
> **Managed By:** Emberline AI Coding Factory

---

## 1. Product Vision & Overview

Emberline is a self-hosted platform that runs the official AI coding CLIs (Claude Code, Codex,
Antigravity, GitHub Copilot CLI, Aider) against a ticket board. It tracks work as tickets, gives each run its
own git worktree, waits out subscription usage limits and resumes after the reset, and puts every change
through per-file, per-line review before it merges. It is managed from any browser, including a phone.

Three principles shape every decision (DESIGN §2):

- **One installation = one user.** Self-hosted, with that user's own subscriptions. Account sharing, rotation
  and quota pooling are non-goals.
- **Real CLIs, your own logins.** Agents are the official CLIs running in a PTY. Emberline does not reimplement
  an agent or call model APIs for the user. Each CLI is logged in once inside the runner, and its credentials
  stay in the runner's home volume.
- **Agents outlive the app.** The PTY daemon runs in its own container. Restarting or upgrading core never
  kills an agent: core reconnects to ptyd and reconciles the live sessions with the database.

The design rationale (principles, topology, scheduler, review, data model, auth, risks) is in
[`docs/DESIGN.md`](docs/DESIGN.md). Installation and use are in the [README](README.md).

### 1.1 Who it is for

| Persona                     | Who                                                                   | Wants                                                                               |
| --------------------------- | --------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| **Operator** (the one user) | A developer who self-hosts Emberline with their own CLI subscriptions | Hand tickets to agents, survive usage limits, review every line before it merges    |
| **Contributor**             | Someone changing Emberline itself (often an Emberline factory run)    | A gate that catches layer violations, contract drift and environment leaks for them |
| **Adapter author**          | Someone adding an agent CLI, possibly under another license           | Depend only on the Apache-2.0 `protocol` and `adapter-sdk` packages, never on core  |

### 1.2 Product user stories

Each story names where it is verified today (tests listed in [`docs/TESTING.md`](docs/TESTING.md)).

- **US-1 Board.** As the operator, I create tickets with a priority and `dependsOn`, move them across
  `backlog → ready → in_progress → review → done`, and a ticket only starts once all its dependencies are merged.
  _Edge cases:_ a dependency cycle is refused; deleting a ticket with a live run is refused (`run_active`).
- **US-2 One worktree per run.** As the operator, every run works in its own git worktree and branch, so two
  agents never edit the same checkout. _Edge cases:_ a pruned worktree also tears down its compose preview.
- **US-3 Usage limits.** As the operator, when a CLI hits its subscription limit the run goes `rate_limited`, the
  lane pauses until `resets_at`, and work resumes on its own after the reset — also across a core restart.
  _Edge cases:_ a pause whose resume time passed while core was down resumes on the next ptyd connect.
- **US-4 Review before merge.** As the operator, I review each run's diff per file and per line, comment, request
  another round, and only an accepted change merges. _Edge cases:_ closing a ticket with a run branch requires
  a merge (`merge_required`); the worktree gate (`build`, `lint`, `test`) must pass first.
- **US-5 Agents outlive the app.** As the operator, I upgrade or restart core without killing an agent; the
  terminal redraws at once from the ptyd snapshot. _Edge cases:_ runs whose ptyd session vanished are ended and
  their slots freed; a runner below `PTYD_MIN_PROTOCOL_VERSION` is refused, fail closed.
- **US-6 Any browser, including a phone.** As the operator, I sign in with the single admin account and use the
  board, terminals and review at phone width. _Edge cases:_ an anonymous call gets 401, a write without the CSRF
  header gets 403.
- **US-7 Factory planning.** As the operator, a planning run writes `.emberline/new-tickets.json` and the tickets
  appear on the board with their dependencies. _Edge cases:_ a malformed file is renamed `*.rejected.json` and a
  toast names the first zod issue; nothing is half-imported.
- **US-8 Stays mine.** As the operator, forge tokens and CLI logins never leave core and the runner home volume;
  there is no account sharing or quota pooling (non-goals, DESIGN §1).
- **US-9 Git page.** As the operator, the factory merges into a working branch I pick (say `develop`), commits pushed
  elsewhere come in by themselves, I follow the history and each commit's diff, manage branches, and promote the
  working branch into main and release it (tag, CHANGELOG.md, forge release with agent-drafted notes) only when I
  approve. _Edge cases:_ a switch is refused while runs are live or waiting to merge; a conflicting pull leaves the
  branch as it was; a rewritten origin waits for **Match origin**, which keeps a backup ref; no push is ever forced.
- **US-10 Calm, scannable screens (EMB-39).** As the operator, every page tells me its state and my next step at a
  glance: short plain labels, one line of help per control, details one click away, and one way to each
  thing. Settings → Providers shows one row per agent CLI with a single status and a single next step. Rules in §3.6,
  acceptance criteria in M6. _Edge cases:_ a stored secret stays visible and removable while its provider is off; a
  failed install or sign-in shows on the collapsed row; unsaved settings are never lost by switching a tab or view.

### 1.3 Milestone 1 user stories (workspace, layering, wire contracts)

Milestone 1 serves the contributor and the adapter author. Its acceptance criteria are in §6 (AC-1.x).

- **US-M1.1 One-command gate.** As a contributor, I run `make check` (or the factory gate in
  `.emberline/worktree.yml`) and one exit code tells me whether format, lint, typecheck, build and tests pass.
- **US-M1.2 Layers are enforced, not documented.** As a contributor, an import that crosses §3.2 fails
  `pnpm lint` with a message pointing at PROJECT.md §3, so review never has to catch it.
- **US-M1.3 Contracts live in one place.** As a contributor, every value that crosses a process boundary has a
  zod schema in `packages/protocol`; core, web, hook and ptyd import it instead of redeclaring the shape.
- **US-M1.4 Hermetic tests.** As a contributor running the suite inside an Emberline runner, the runner's own
  Docker engine, run token and provider keys never reach a test, so the result matches CI.
- **US-M1.5 Third-party adapters.** As an adapter author, I implement an agent against `adapter-sdk` and
  `protocol` alone (Apache-2.0, no other workspace dependency) without pulling AGPL code.

---

## 2. Technology Stack

- **Language & runtime:** TypeScript 5 (strict, `NodeNext` modules) on Node.js ≥ 22.12, a pnpm 10 workspace.
- **Frontend:** React 19 + Vite, with TanStack Query, wouter, xterm.js and Monaco. A single-page app that covers the board, the terminals and the diff review, with route- and pane-scoped `ErrorBoundary` isolation (`components/ErrorBoundary.tsx`), async loading/retry banners, and client-side search/filter domain modules (`boardFilter.ts`, `runFilter.ts`, `roadmapFilter.ts`).
- **Backend:** Fastify (REST + `@fastify/websocket`) in `apps/core`, plus `apps/ptyd`, a node-pty host behind a Unix-socket RPC, so agents outlive core restarts.
- **Database:** SQLite through better-sqlite3 and Drizzle ORM (WAL mode, SQL migrations in `apps/core/drizzle`). It is one embedded file for a single-user install and needs no server.
- **Styling:** Plain CSS with design tokens as custom properties in `apps/web/src/index.css`, shared UI primitives in `apps/web/src/components/ui/` and `apps/web/src/ui.css`, error/filter UI primitives in `apps/web/src/error-filter.css`, responsive workbench breakpoints in `apps/web/src/responsive.css`, and per-surface CSS files (`sidebar.css`, `dashboard-ux.css`, `project-status.css`, `board-ux.css`, `roadmap-ux.css`, `git-page.css`, `docker-ux.css`, `build-outputs-ux.css`, `code-explorer.css`, `live-browser.css`, `project-settings-ux.css`, `wizard-ux.css`, `home.css`, `help.css`, `welcome.css`, `run-page.css`, `run-parts.css`, `ask.css`, `composer.css`, `providers.css`, `settings-panels.css`, `settings-sections.css`). No CSS framework.
- **Testing:** Vitest for unit and integration tests across all packages (how to run them and what covers which workflow: [`docs/TESTING.md`](docs/TESTING.md)). `e2e/smoke.mjs` is an end-to-end smoke test against an isolated core + runner + ops stack, and `e2e/ui/run.mjs` is a Playwright ticket-to-merge regression suite on the same stack (wizard import from a git URL, a card following the agent, an Inbox question, a blocking review comment closing the merge gate, a usage-limit pause that auto-resumes, a release cut on the Git page). It uses the fake forge (`e2e/fake-forge.mjs`) and a scripted Claude stand-in (`e2e/fake-claude.mjs`, set as `EMBERLINE_CLAUDE_COMMAND`); a failed scenario leaves a trace zip and screenshot in `e2e-results/`, which CI uploads. `e2e/isolation.sh` (with `e2e/isolation/run.mjs`), run by `make e2e` after the smoke test, is the isolation regression suite: SECURITY.md's "The shared runner" guarantees as named tests SR-01–SR-20 (table in `docs/TESTING.md`), checked from an agent terminal (ptyd, inherited terminals, ops and core processes, SSH keys, the browser daemon) and from ops, a container named `docker` and the host (cookie replays, the git gateway, volume scan, mounts); reverting the 0.7.0 terminal-inheritance fix fails SR-05/SR-06. `make e2e-upgrade` (`e2e/upgrade-paths.sh`, CI step) seeds 0.5/0.6/0.7 data volumes, upgrades them to the current images and checks the pre-migration snapshot, seeded rows, secrets, the ops-missing banner and a snapshot rollback; it fails if any migration lacks a snapshot or breaks a seeded row, and checks that an upgraded project has auto-pull on and its default branch as the working branch.
- **Authentication:** A single admin account with an argon2id password chosen by the first visitor. HTTP-only session cookies, plus a per-login key sent as the CSRF header and the WebSocket subprotocol (DESIGN §3.8).
- **Wire contracts:** zod schemas in `packages/protocol` validate every boundary: REST bodies, WebSocket events, hook payloads, ptyd RPC and `.emberline/worktree.yml`.
- **Deploy target:** Docker Compose (`compose.yaml`). One multi-stage `Dockerfile` builds the `core` and `runner` images and a `check` stage that serves as the CI gate.

---

## 3. Architecture & Engineering Standards

### 3.1 Components and how they communicate

| Component                  | Container       | Talks to                                                                                                |
| -------------------------- | --------------- | ------------------------------------------------------------------------------------------------------- |
| `apps/web` (browser UI)    | served by core  | core over HTTP (`/api/*`) and WebSockets (`/api/events`, `/api/terminals/:id/ws`), typed by protocol    |
| `apps/core` (API + engine) | `core`          | SQLite (sole owner); runner and ops ptyd over Unix-socket RPC (`ptyd-bridge.ts`); forges over HTTPS     |
| `apps/ptyd` (PTY host)     | `runner`, `ops` | serves length-prefixed JSON RPC (`spawn`, `list`, `attach`, `write`, `resize`, `snapshot`, `kill`)      |
| agent CLIs                 | `runner`        | run inside runner ptyd sessions; report through `emberline-hook`                                        |
| `packages/hook`            | `runner`        | core over HTTP (`/api/internal/hooks`, per-run token), plus the Emberline MCP server for agents         |
| runner git                 | `runner`        | core's git gateway (`/api/internal/git/<capability>/…`, `apps/core/src/git-gateway/`) over smart HTTP   |
| ops (runner image)         | `ops`           | core's own commands (git for imports/merges/pushes, the Docker CLI for previews) on its own ptyd socket |
| `docker` (rootless dind)   | `docker`        | agents and previews reach it over mutual-TLS tcp 2376; the host socket is never mounted                 |

Data flow:

- **Browser ↔ core:** REST for commands and reads. `/api/events` streams board, run and notice events, and
  `/api/terminals/:id/ws` carries one terminal's I/O. Mutating calls send the per-login key as the CSRF header, and WebSockets send it as a subprotocol.
- **Core ↔ ptyd:** each container's ptyd listens on a Unix socket in a shared volume. The runner's socket is `ptyd-socket`, and
  `ops-socket` is mounted only in core and ops. Frames are length-prefixed JSON parsed with the ptyd schemas in
  `packages/protocol`. `snapshot` returns the `@xterm/headless` screen, so a reconnecting client redraws at once.
- **Agent → core:** the CLI's hooks call `emberline-hook`, which POSTs a zod-validated event to `/api/internal/hooks` with the run's
  token. Core drives the run state machine from hooks first, then transcripts, then the screen.
- **Runner git → forge:** the runner holds no forge credentials. For each git command core issues a one-time capability URL,
  bound to one repository, service and (for a push) ref, and accepted only from the runner's address. Core adds the
  credentials (an HTTPS token or Emberline's SSH key) and streams the traffic to the upstream server.

Invariants (DESIGN §2):

- Core never runs workspace code. Git, builds, tests and installs run in the runner or ops through ptyd.
- Agents outlive core. On start, core reconnects to ptyd and reconciles live sessions with the database.
- Forge tokens never leave core. Runner git goes through core's one-time git gateway URL.

### 3.2 Package layering

```
packages/protocol        zod schemas + types (ptyd RPC, hooks, REST/WS API, worktree.yml)  → zod only
packages/adapter-sdk     ProviderAdapter contract, shared limit/reset helpers, CLI wrapper → nothing
packages/adapter-claude  Claude Code (+ Antigravity, Copilot, Aider wrappers), personas   → protocol, adapter-sdk
packages/adapter-codex   Codex CLI launch, limits from hook, rollout transcript, screen   → adapter-sdk
packages/adapter-opencode OpenCode on models of your own servers (Apache-2.0)            → protocol, adapter-sdk
packages/hook            emberline-hook + CLI wrappers + MCP server                       → protocol
apps/ptyd                PTY host daemon                                                  → protocol
apps/web                 React UI (browser: no Node built-ins)                            → protocol
apps/core                Fastify API, scheduler, runs, review, factory, SQLite            → all packages, ptyd/client
```

`eslint.config.js` (`LAYERS`) enforces these edges, so `pnpm lint` fails on any import that crosses a layer.
Core reaches every CLI through one typed registry, `Record<AgentId, ProviderAdapter>` in `apps/core/src/runs/providers.ts`
(launch spec, persona framing, headless-mode check, hook state, rate-limit and transient-error detection); core itself
parses no CLI's wording. Each adapter's `ratelimit.test.ts` runs fixtures of real CLI output (`src/fixtures/`), checked
in signal order: hooks first, transcripts second, the screen last (DESIGN §5).
Tests and `test-*.ts` helpers are exempt, for example core's agent harness starts a real `ptyd/server`.
`protocol`, `adapter-sdk` and `adapter-opencode` are Apache-2.0 so third-party adapters can use any license. Everything else is AGPL-3.0-or-later.

### 3.3 Domain contracts

- **Board:** `Project` → `Ticket` (columns `backlog | ready | in_progress | review | done`, priority, `dependsOn`) → `Run`
  (`queued | starting | working | waiting_input | rate_limited | done | failed`) → `RunEvent`
  (source `hook | transcript | screen | user | system`). Types: `packages/protocol/src/api/{projects,tickets,runs}.ts`
  and `packages/adapter-sdk/src/index.ts`. Tables: `apps/core/src/db/schema.ts`.
- **Run & ticket engine modules:** `RunService` (`runs/service.ts`) and `TicketService` (`tickets/service.ts`) keep their public
  signatures and delegate to focused modules. `runs/lifecycle.ts` holds the run state machine as discriminated unions
  (`hookTransition`, `stopTransition`, `exitTransition`, reconcile's `openRunStep`) and `applyRunEvent`, the one atomic event+state write.
  `runs/worktree.ts` creates run workspaces, merges a run's branch into main (`mergeRunBranch`), answers garbage collection's
  keep verdicts (`KeptWorktrees`) and runs teardown-then-prune jobs under the prune lock (`WorktreeTeardowns`).
  `runs/gates.ts` holds the pipeline gates over a `GatePass` (worktree.yml, worktree commands, build/lint/test, secret and
  anti-slop guard, cross-provider critic, blocking review) returning a `GateOutcome` (`pass | merge_blocked | halt`), plus the
  pre-commit secret guard. `tickets/dependencies.ts` resolves `dependsOn` and finds unblocked tickets; `tickets/columns.ts`
  maps run states to board columns and positions.
- **Scheduling:** `QuotaWindow` and scheduled jobs live in SQLite, so restarts keep every timer (`api/scheduler.ts`, `api/usage.ts`).
  `quota_windows` is the pause table: lane (provider), `resets_at`, `resume_at`, reason and the run that hit the limit; open pauses
  are served by `quota_windows_open_idx` (migration 0029). The scheduler keeps no queue, slot or pause state in memory: after every
  pass it re-arms one timer for the next stored resume or retry time (`scheduler/next-wake.ts`), and on each ptyd connect
  `Scheduler.recover()` first ends runs whose sessions ptyd no longer reports (freeing their slots), then resumes due pauses.
- **Review:** per-run diffs, line comments and review rounds (`api/review.ts`). `ReviewPage.tsx` and `ReviewView.tsx`
  render an inline merge-gate blocking banner with comment anchor links (`reviewGate.ts`, `components/review/MergeGateBanner.tsx`),
  a virtualised hierarchical file tree with rolled-up comment/blocking tabular counts (`reviewTree.ts`, `components/review/ReviewFileTree.tsx`),
  keyboard navigation (`j`/`k` file, `n`/`p` comment, `c` add comment, `b` toggle blocking, `?` shortcut sheet via `reviewShortcuts.ts`),
  and lazy LRU-bounded Monaco diff models (`components/review/monacoModelPool.ts`, `review-keyboard.css`).
- **Worktree config:** `.emberline/worktree.yml` with `setup`, `services` and `checks` (`api/worktree-config.ts`).
  Before `setup` runs (a run's worktree and the build gate), core provisions the package manager package.json's
  `packageManager` pins when a setup command names it and the runner's PATH lacks it: today pnpm, installed at exactly that
  version with `npm install -g` into the runner-tools volume (`apps/core/src/toolchain/package-manager.ts`). The run records
  `worktree_toolchain_installed` ("Installed pnpm 10.15.0 for setup") or `worktree_toolchain_failed`; npm and yarn projects are untouched.
- **Compose preview environments:** one stack per worktree (`apps/core/src/docker/compose-preview.ts`): its own project name,
  a host port from `EMBERLINE_PREVIEW_PORTS_DOCKER`, cpu/memory caps from `EMBERLINE_PREVIEW_CPUS` / `EMBERLINE_PREVIEW_MEMORY_MB`
  (default 1 cpu, 1024 MB per container), and a refusal of fixed `container_name`/volume/network names (`docker/compose-isolation.ts`).
  Torn down on prune and on ticket Done. `GET /api/projects/:id/container-preview/environments` returns
  `ComposePreviewEnvironmentsResponse` (`api/previews.ts`: `starting | healthy | failed | stopped`).
- **Factory tickets:** `.emberline/new-tickets.json`, ingested by core when a run finishes (`apps/core/src/tickets/`).
- **Agent-written factory files:** `.emberline/new-tickets.json` / `tickets.json`, `roadmap-generated.json` and
  `brainstorm-suggestions.json` are contracts in `packages/protocol/src/api/agent-files.ts` (`NewTicketsFile`,
  `GeneratedRoadmapFile`, `BrainstormSuggestionsFile`). Core reads them with `parseAgentFile`
  (`apps/core/src/factory/agent-files.ts`, `safeParse`, no casts). A file that fails is renamed to `*.rejected.json`
  and `TicketService` emits a `notice` (`ProjectNotice`, the `project_notice` event on `/api/events`) naming the
  first zod issue, which the web shows as a toast.
- **Board export:** `GET /api/projects/:projectId/tickets/export?format=csv|json&status=<columns>` (`api/ticket-export.ts`).
  The strict query schema rejects unknown formats, statuses and keys. JSON carries whole-board status counts and the done ratio;
  CSV is RFC 4180 with a UTF-8 BOM and neutralises formula-leading cells (`apps/core/src/tickets/export.ts`). The board's Export menu downloads it.

- **Task labels:** `tickets.labels` (JSON, up to `TICKET_LABELS_MAX`), a person's own; an issue's stay in `external.labels`.
  `labelKey` (`api/tickets.ts`) makes "Bug" and "bug" one, and core keeps the spelling the project uses already. The board's
  filter reads both kinds (`labelsOf` in `boardFilter.ts`). A label is no triage of an imported issue, and no agent reads it.

- **Bulk board actions:** `POST /api/projects/:projectId/tickets/bulk` takes a `BulkTicketBody` (`packages/protocol/src/api/ticket-bulk.ts`,
  a discriminated union over `move | priority | persona | add_label | remove_label | delete`, 1–`BULK_TICKET_LIMIT` (100) ids or keys, strict keys) and
  returns a `BulkTicketResult` (`updated`, `removed`, `unchanged`, `failed`). `apps/core/src/tickets/bulk.ts` applies each ticket
  through `TicketService.update`/`remove` in board order, so dependents and auto-dispatch behave as for a single edit. It refuses,
  per ticket, a move or delete of a ticket with a live run (`run_active`) and a bulk close of a ticket with a run branch
  (`merge_required`: merging it on its run's page closes it). The board's **Select** mode (`hooks/useBoardSelection.ts`,
  `boardSelection.ts`, `components/BoardBulkBar.tsx`, `board-bulk.css`) keeps refused tickets selected and lists why.

- **Git page:** types in `packages/protocol/src/api/git.ts` (`GitPageStatus`, `GitCommitsPage`, `GitBranch`, `GitSync`,
  `ReleaseJob`, `ReleaseDraft`); `apps/core/src/git-page/` (`history.ts` commits and diffs, `branches.ts` branches and the
  working branch, `sync.ts` pull and auto-pull every `AUTO_PULL_INTERVAL_MS` (2 minutes), `release.ts` the release job,
  `release-notes.ts` the agent's draft) behind `GitPageService`, routes in `routes/git.ts`, and the page in
  `apps/web/src/pages/GitPage.tsx` with `components/git/*`. Its state lives in the project's repository settings JSON
  (`db/project-settings.ts`: `workingBranch`, `autoPull` (absent: on), `sync`, `pulledOids`, `releaseDraft`, `releaseJob`).
  Routes, all under `/api/projects/:id/git`: `GET` (status) and `PATCH` (`{ autoPull }`); `GET /commits?ref=&cursor=`,
  `GET /commits/:sha`, `GET /commits/:sha/file?path=`; `GET /compare?base=&head=`, `GET /compare/file?base=&head=&path=`;
  `GET /branches`, `POST /branches` (`{ name, from: main | working }`), `DELETE /branches/:name?remote=1`;
  `POST /working-branch` (`{ branch }`); `POST /fetch`, `POST /pull`, `POST /pull/ticket`, `POST /match-origin` (`{ branch }`);
  `POST /release/draft`; `POST /release` (`{ mode: publish | promote_only, version, notes, head }`, 202, the job runs in the
  background), `POST /release/retry` (202) and `POST /release/undo-promote`. The release steps run in order
  `promote → checks → changelog → push_main → tag → push_tag → forge_release → sync_working`; the checks run in core's own
  worktree under the compose project `emberline-release-<id8>`, and the forge release goes through `ForgeService.createRelease`.

Every value that crosses a process boundary is parsed with its zod schema on arrival. New contracts go into
`packages/protocol` first, then core and web consume them.

### 3.4 Engineering standards

- Strict TypeScript (`noUncheckedIndexedAccess`, `verbatimModuleSyntax`). No `any`, no `@ts-ignore`.
- Type-aware ESLint rules ban floating and misused promises. Prettier formats everything.
- Schema changes go in `apps/core/src/db/schema.ts`, then `make db-generate` writes a Drizzle migration. Migrations are append-only,
  and `apps/core/src/db-schema.test.ts` fails the test gate when the schema and the migrations drift apart.
- Tests are hermetic. `apps/core/src/test-setup.ts` strips the host runner's Docker, run and provider variables
  and points the runner home and tools at absent paths, so the suite gives the same result inside an Emberline runner and in CI.

### 3.5 Commands (from the repo root)

| Command                                   | What it does                                                                                               |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `pnpm install --frozen-lockfile`          | Install the workspace                                                                                      |
| `pnpm dev`                                | Run the dev servers for all packages in parallel                                                           |
| `pnpm build`                              | Build every package (`tsc`; Vite for web)                                                                  |
| `pnpm lint` / `pnpm typecheck`            | ESLint (including layer boundaries) / `tsc --noEmit` per package                                           |
| `pnpm test`                               | Vitest across `{apps,packages}/*/src/**/*.test.ts`                                                         |
| `pnpm format:check`                       | Prettier check                                                                                             |
| `make check`                              | All of the above inside the dev toolbox container                                                          |
| `make ci`                                 | The Dockerfile `check` stage: the CI gate                                                                  |
| `make e2e`                                | Smoke test, Playwright suite and isolation suite on an isolated stack (`E2E_TAG` picks the image tag)      |
| `make e2e-upgrade`                        | Upgrade paths from 0.5/0.6/0.7 volumes and the rollback drill                                              |
| `pnpm supply-chain` / `make supply-chain` | Release gate: install scripts + `pnpm audit --prod`/`--dev` vs `scripts/supply-chain/audit-allowlist.json` |
| `make up` / `make down`                   | Production stack (core, runner, ops, docker)                                                               |

The factory build gate (`.emberline/worktree.yml`) runs `pnpm run build`; `pnpm run lint`, `pnpm run typecheck` and
`pnpm run format:check`; and, as its test check, `docker build --target check .`, the same check stage CI runs.

### 3.6 UI rules (M7)

These rules govern every web surface and are what a UI ticket is reviewed against. The measure is a developer who has
never seen Emberline: they add a project, start a task, answer a question, review and merge without the README.

**One way to each thing.** Pages may be merged, moved and deleted. What a person can _do_ stays unless the owner
agrees to drop it; a second route to the same thing goes. A replaced surface is deleted in the change that replaces it,
and its old address redirects.

- **Navigation.** The sidebar is the only navigation: Home, the projects (the open one with Tasks, Code, Git and
  Project settings), Help and Settings. A phone gets the same destinations as a bar at the bottom, with Help on top of Settings. The head of a page
  is one bar with its title, its views and its own actions, never a link to another page. It stays in place while the page
  scrolls (on a phone a project's tabs do that for its pages), leads **Back** where nothing else does, as on a terminal, and names the project before the title. A run's head has two lines more, for its status and its views.
- **Help and the introduction.** Help (`/help`) opens at the topic of the page a person is on; its texts are in
  `components/help/content.tsx`. The introduction (`/welcome`) opens once on a new install, can be skipped, and leads back from
  Help. Both name buttons and pages exactly as they stand on the screen: a change that renames or moves something changes them too.
- **Status.** A run has one status, derived on the server (`packages/protocol/src/api/run-status.ts`) and shown the same way
  everywhere, notifications included: **Needs you**, **Ready to review**, **Working**, **Waiting** (for what, and until
  when), **Done**. Done with its check mark is for merged work only; a run that was stopped, failed or closed says that instead
  (`statusName`, `markOf`). It rolls up from run to task to project. `RunState` is internal and is never shown. The number of
  runs that need you appears once, beside Home; **While you were away** counts only what is new since the last visit and never lists a run a second time. Home lists open work first and finished work under it. Beside them, or between the two on a narrow screen, **Usage** sums up the agents' tokens, speed and limits, with only figures their own logs report. Colour is never the only signal.
- **One page per run.** Every link to a run leads to `/runs/:id`: Activity, Changes and Terminal under one head with at
  most one primary action, and one message box. Looking at a run never restarts, resizes or types into its agent. What
  an agent wrote is untrusted. On a wide screen the changed files, the checks, the agent and the branch stand beside
  Activity. Of a message, only the person's own words show at first; what Emberline added is a press away. What a CLI doesn't report is not made up.
- **One way to start work.** The New task box, opened by the button, `N` or the palette; another page that wants an agent
  opens it with a prepared text. The assistant is the other door: it turns a request into tasks on a card, and Start is
  the person's yes. Its button never covers a page's own controls: where the lower edge is taken it stands in the sidebar,
  on a phone in the project's bar. A task that can't start says why, next to the fix.
- **The next step is a button.** Something that asks for a person carries the button that answers it, on the row where
  it is shown. Anything that needs attention is never hidden behind a disclosure.
- **One button for one thing.** Where a thing can be done in two ways, one button does the way used last and an arrow
  beside it has the others (`.split-btn`). What is easy to put back, such as a dismissed idea, happens at once and offers
  **Undo**; what is not, asks first.
- **It remembers.** This browser keeps what a person arranged: the width of columns (`ColumnResizer`), the open files and
  folders of a project (`codeMemory.ts`), the folded sidebar.
- **Keys.** `Ctrl K` finds anything, `N` starts a task, `Ctrl P` finds a file on Code, `J` and `K` go through the runs on
  Home, and `1` to `9` go to an answer, which `Enter` then sends. In the files on Code, `Space`, or `Shift` with
  an arrow, picks, `F2` renames and `Delete` deletes. A key does nothing while a person types or a dialog is open.
- **Progressive disclosure.** The default view shows state and the next step. Explanations, rare actions and advanced
  fields go behind a `Disclosure`, a `HelpHint` or a **More** menu (`apps/web/src/components/ui/`).
- **Words.** One `h1` per page, a plain noun of at most three words. Sentence case everywhere; no eyebrows, no chained
  headings ("A & B"), no product jargon. A button says what it does in at most three words and keeps that name through
  the whole flow. At most one visible sentence of help per control. An error says what happened and what to do.
- **Before something is lost.** An action that removes work names what goes and how much, and asks. What can be kept as
  a backup is.
- **Colour and type.** Colours, corners, fonts and the five text sizes come from the tokens in `styles/base.css`; no hex in new CSS, no
  `style={{…}}`. Ember is for the primary action and for Needs you. Monospace is for code, paths and ids. A project has a colour of its own
  (`projectHue.ts`, `[data-hue]`), always beside its name and never a sign of a state. No box inside a box and no pill unless it carries a status.
- **The sheet.** On a wide screen the page is one sheet (`--sheet`) on the ground the sidebar lies on. Code and a run use
  it to its edges and part their columns with a line. Board columns have a heading and no ground of their own.
  A list beside what is open from it fills the window: both end at its lower edge and scroll on their own.
- **Cards.** What belongs together lies on one card: `--surface`, a `--border`, `--radius-lg` and `--shadow-sm` (`.ui-card`).
  Its rows are parted by `--line`, never by boxes of their own. Lists, settings and forms begin at the edge of the title and are at most `--page-width` wide; the board, Git and code take the whole page. Cards and chosen options on a tinted ground use `--raised` on `--well`.
  Buttons and fields in a row are equally high. A choice from a list is a `Select` (`components/ui/Select.tsx`), never the native
  `<select>`, which opens as a system popup on a phone. A page or column with nothing in it says what goes there (`EmptyState`).
- **Everyone can use it.** WCAG 2.2 AA in both themes, `prefers-reduced-motion`, visible focus, everything by keyboard.
  At 390 px no page scrolls sideways and a finger gets 44 px, around a small control rather than by stretching it.
- **Settings have two levels.** Basic is what a person needs in the first week; Advanced is the rest. Every setting has one
  place, and the search on the page and the palette both find it by the words people use for it (`settings/sections.ts`).
- **States.** Every list and form has loading, empty, error and busy states. `title=` never carries the only copy of a fact.
- **Guards.** `uxCopy*.test.ts` checks the words and tokens, `contrast.test.ts` the colours, `*Density.test.ts` that the
  default view of a surface stays short (`uxDensity.ts` counts the visible words), and `e2e/ui/run.mjs` the main path.
  A test changes because the design changed, never just to pass.

---

## 4. Reference Specifications & Domain Context

- [`docs/DESIGN.md`](docs/DESIGN.md): architecture and design decisions.
- [`SECURITY.md`](SECURITY.md): threat model, container privileges, secrets, SSH keys and host key checks.
- [`CONTRIBUTING.md`](CONTRIBUTING.md): workflow and conventions.
- [`CHANGELOG.md`](CHANGELOG.md): release history. The current version is in `package.json`.

---

## 5. AI Coding Factory Personas & Responsibilities

- **Product Owner (`product_owner`):** Maintains this `PROJECT.md`, refines user stories, and defines clear acceptance criteria.
- **System Architect (`architect`):** Owns directory structure, module interfaces, API contracts, and architectural coherence.
- **UI/UX Engineer (`ui_ux`):** Owns design tokens, component ergonomics, accessibility, and responsive behavior.
- **Software Engineer (`coder`):** Implements features and bug fixes cleanly with accompanying tests.
- **Database Architect (`dba`):** Owns schema design, migrations, indexes, and query performance.
- **QA & Test Engineer (`qa`):** Owns unit, integration, and E2E test suites and regression verification.
- **Security Engineer (`security`):** Audits authentication, input validation, permissions, and dependency safety.

These seven are predefined. A person can edit them and put them back, and add personas of their own; an added one works like the predefined persona it is based on wherever the order of tasks, review rules or commit types depend on the role. A deleted persona stays on record with a stand-in: open tasks move to the stand-in, finished ones keep the name, and it can be restored. `coder` and `product_owner` cannot be deleted, because Emberline gives them work itself.

---

## 6. Milestones & Delivery Checklist

- [x] **M1 — Workspace, layering and wire contracts:**
      The pnpm workspace and the layering in §3.2 are enforced by lint. The gate (format, lint, typecheck, build, test) passes, and the test suite is hermetic. The contracts are in `packages/protocol` and `packages/adapter-sdk`.
      Acceptance criteria below; each is testable, and **Guard** names what fails when it regresses.

      | AC     | Given / when / then                                                                                                                                                                                                         | Guard                                                                     |
      | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
      | AC-1.1 | On a clean checkout, `pnpm install --frozen-lockfile` succeeds on Node ≥ 22.12 / pnpm 10, and an out-of-date lockfile fails it instead of rewriting it.                                                                     | `make ci` (Dockerfile `check` stage)                                      |
      | AC-1.2 | `pnpm format:check && pnpm lint && pnpm typecheck && pnpm build && pnpm test` exits 0; any one failing step makes `make check` exit non-zero.                                                                                | `make check`, `.emberline/worktree.yml` checks                            |
      | AC-1.3 | An import of `@emberline/core`, `web`, `hook` or `ptyd/server` from a lower layer (and of anything but `protocol`/`adapter-sdk` from `adapter-claude`, anything but `protocol` from `hook`/`ptyd`/`web`) fails `pnpm lint` with "Crosses a package layer boundary". Sub-path imports (`@emberline/x/y`) are caught too. | `eslint.config.js` `LAYERS`; `apps/core/src/workspace-layers.test.ts` |
      | AC-1.4 | A `node:*` import in `apps/web/src` fails `pnpm lint`. `*.test.ts`, `test-*.ts` and `test-setup.ts` are exempt from AC-1.3/1.4.                                                                                              | `eslint.config.js`; `apps/core/src/workspace-layers.test.ts` |
      | AC-1.5 | `packages/protocol` depends on `zod` only and `packages/adapter-sdk` on nothing; both are `Apache-2.0`, as is `adapter-opencode`; every other package is `AGPL-3.0-or-later`.                                                                           | package manifests; `apps/core/src/workspace-manifests.test.ts` |
      | AC-1.6 | Strict TypeScript everywhere (`strict`, `noUncheckedIndexedAccess`, `verbatimModuleSyntax`, `NodeNext`); no `any`, `@ts-ignore` or `@ts-expect-error` in `src`.                                                          | `tsconfig.base.json`, `pnpm typecheck`, type-aware ESLint                 |
      | AC-1.7 | Every boundary schema rejects malformed input with a zod issue, not a throw or a cast: ptyd request/response/event frames, hook envelopes, REST bodies, `/api/events` messages, `.emberline/worktree.yml` and the agent files. | `packages/protocol/src/**/*.test.ts`, `apps/ptyd/src/server.test.ts`; `packages/protocol/src/{ptyd,hooks}.test.ts` |
      | AC-1.8 | A ptyd that reports a protocol below `PTYD_MIN_PROTOCOL_VERSION` gets no spawn or exec from core (fail closed); the status page says which version core needs.                                                             | `apps/core/src/ops.test.ts`                                               |
      | AC-1.9 | With `DOCKER_HOST`, `EMBERLINE_RUN_ID`, `EMBERLINE_HOOK_TOKEN`, `EMBERLINE_CORE_URL` and provider API keys set in the shell, no test sees them, and `EMBERLINE_RUNNER_HOME` / `EMBERLINE_TOOLS_DIR` point at absent paths. | `apps/core/src/test-setup.ts`; `apps/core/src/workspace-manifests.test.ts` |
      | AC-1.10 | Tests import workspace packages from source (vitest aliases), so `pnpm test` passes on a checkout where nothing was built.                                                                                                 | `vitest.config.ts`                                                        |
      | AC-1.11 | No `.skip(`, `xit(` or `test.todo(` in any test file; capability-dependent tests skip only when the host capability (e.g. a Docker engine) is absent and run in `make ci`.                                             | `docs/TESTING.md` rule; `apps/core/src/workspace-manifests.test.ts` (also bans `.only(`) |

      Edge cases M1 must hold: a type-only import across a layer is still a crossing (lint does not exempt `import type`);
      a new workspace package must be added to `WORKSPACE` and given a `LAYERS` entry in `eslint.config.js` (and a row in the `ALLOWED` matrix of `workspace-layers.test.ts`, which fails until it has one); a schema widened with
      `z.looseObject` (hook payloads) still type-checks its known fields (a non-string `session_id` is rejected) while passing unknown ones through.

- [x] **M2 — Domain model, persistence and the run engine:**
      Every table is declared in `apps/core/src/db/schema.ts` (DESIGN §3.7) and opened through `openDb` (WAL, foreign keys,
      a backup before pending migrations). Services in `apps/core/src/{tickets,runs,scheduler,review,repository}` own the domain
      logic, and the scheduler keeps its queue and quota pauses in SQLite (§3.3). `apps/core/src/db-schema.test.ts` guards the schema against drift from the append-only migrations.
      Event retention (`runs/event-retention.ts`, `EMBERLINE_EVENT_RETENTION_DAYS`, default 90, `0` off) compacts old `done`
      runs to their state changes, summary, handoff note and usage totals (`run_event_compactions`); `event-indexes.test.ts`
      holds the inbox and board to a fixed number of statements, none scanning `run_events`, on a seeded 100k-event
      database and pins the hot query plans.
- [x] **M3 — Board, runs and review in the browser:**
      The board (create, drag between columns, dependencies, start/prompt runs, review, accept/merge, export) and its bulk actions
      (`ticket-bulk-route.test.ts`, `boardBulkBar.test.ts`, `boardSelection.test.ts`) are covered end to end through the REST API
      and the React views. Acceptance criteria below; `apps/core/src/m3-workflows.test.ts` drives AC-3.1–3.6 through the REST
      routes the web calls and parses every response with its protocol schema.

      | AC     | Given / when / then                                                                                                                                                                  | Guard                                                                                   |
      | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------- |
      | AC-3.1 | A ticket created with a priority and persona lands in `backlog` with a project key and moves through `ready → in_progress → review → done`; a malformed body is 400 and an unknown project or ticket 404, writing nothing. | `m3-workflows.test.ts`, `tickets.test.ts`                                               |
      | AC-3.2 | `dependsOn` by key or id fills `blockedBy`; a cycle (self included) is 409 `dependency_cycle` and leaves the stored set alone; moving the dependency to `done` empties `blockedBy`.   | `m3-workflows.test.ts`, `ticket-dependencies.test.ts`                                   |
      | AC-3.3 | Deleting a ticket while an agent still works on it (a turn under way, or a usage-limit pause that will resume; `isLiveRun` in `tickets/bulk.ts`) is refused, 409 `run_active` from `DELETE /api/tickets/:id` and a `run_active` failure in bulk; the drawer disables Delete meanwhile. A finished turn held open for review does not block it; a deleted ticket's runs are kept (`ticketId` null). | `m3-workflows.test.ts`, `tickets.test.ts`, `ticket-bulk-route.test.ts`                  |
      | AC-3.4 | A bulk close of a ticket with a run branch is refused (`merge_required`); **Merge** on the run's page merges it, or "Move to Done without merging" closes it on purpose.                      | `m3-workflows.test.ts`, `ticket-bulk-route.test.ts`, `worktree-merge.test.ts`           |
      | AC-3.5 | The board export is valid `TicketExport` JSON (or RFC 4180 CSV) with whole-board counts; an unknown format, status or query key is 400.                                              | `m3-workflows.test.ts`, `ticket-export-route.test.ts`, `boardExport.test.ts`            |
      | AC-3.6 | Every board write is 401 without a session and 403 without the CSRF header, and changes nothing.                                                                                     | `m3-workflows.test.ts`, `auth-coverage.test.ts`                                         |
      | AC-3.7 | Review shows a run's diff per file, takes line comments and rounds, and a blocking comment closes the merge gate until it is resolved.                                               | `review*.test.ts`, `reviewGate.test.ts`, `reviewTree.test.ts`, `e2e/ui/run.mjs`         |

- [x] **M4 — Hardening: auth coverage, isolation and the end-to-end gate:**
      Gate verified (lint, typecheck, build, 3400+ tests). `apps/core/src/auth-coverage.test.ts` sweeps every registered `/api` route:
      anonymous callers get 401 outside the public, internal and demo-token routes, writes without the CSRF header get 403, and
      internal hook routes stay closed without a run token. A new route that forgets authentication fails that test.
      `make e2e` runs `e2e/smoke.mjs` and the isolation suite (`e2e/isolation.sh`, SR-01–SR-20) against an isolated core + runner + ops stack seeded with 0.6.x volumes.
      Supply chain: the CI `supply-chain` job gates every image push. It blocks unallowlisted high or critical `pnpm audit --prod`
      advisories, critical `pnpm audit --dev` advisories and any install script outside `better-sqlite3`, `esbuild` and `node-pty` (`scripts/supply-chain/`, tests in
      `gate.test.ts`; `strictDepBuilds` in `pnpm-workspace.yaml`). Pushed images get an SPDX SBOM and a cosign keyless signature
      and attestation (verification: SECURITY.md).

- [x] **M5 — Conflict-aware merging and self-healing merges (EMB-31):**
      Parallel tickets that edit the same files (`PROJECT.md`, `Makefile`, `.github/workflows/ci.yml`) used to end in
      "Could not merge EMB-24 into the main workspace (conflicts in …); it was left unchanged." and a person had to fix it.
      Conflicts are now handled in three layers, cheapest first; each layer is its own module so `tickets/service.ts` only gains call sites:

      1. **Prevent** (`tickets/overlap.ts`): a ticket's _claimed paths_ are the repo paths in its body's `## Target Files`
      section. Dispatch defers a ready ticket whose claims overlap a busy run's claims or the files that run's branch already
      changed (`git diff --name-only <main>...<branch>`), until that run is merged or held. _Shared hot files_
      (`PROJECT.md`, `CHANGELOG.md`, `README.md`, `docs/**`, lockfiles) never defer: layer 2 handles them. Factory setting
      `serializeOverlappingTickets` (default on). The planner prompt asks for `## Target Files` and for `dependsOn` between tickets that edit the same code file.

      2. **Self-heal deterministically** (`factory/conflict-heal.ts`): when the merge into main conflicts, core merges main into the
      run's branch in its worktree with `merge.conflictStyle=diff3` and resolves every hunk whose base side is empty (both sides
      only _added_ lines at the same spot) as ours-then-theirs; lockfile conflicts are left for the agent. If every conflicted
      file is resolved, it commits `Merge <main> into <branch> (auto-resolved: …)`, runs the worktree gate (build/lint/test) again and merges into main; a
      failing gate, no gate at all (the build gate off, or nothing to verify: an unchecked union never lands), or any hunk that
      is a real edit/edit conflict aborts the heal (worktree back to its tip) and goes to layer 3.
      Factory setting `autoResolveAdditiveConflicts` (default on). Event `conflict_auto_resolved` with the files.

      3. **Escalate to an agent**: the run's own session gets the resolution prompt (as before, `CONFLICT_ATTEMPT_CAP`); when it
      cannot take a prompt (ended and not resumable) or the cap is spent with main still moving, core starts a _resolver run_ on
      the same ticket, worktree and branch (`conflict_resolver_started`), whose completion goes through the normal pipeline. A
      person's close (Merge on the run's page, drag to Done → `POST /api/projects/:id/sync-worktree`) takes the same ladder instead of
      returning a bare failure: `SyncWorktreeResponse.resolution` is `auto_resolved | agent_resolving | resolver_started | manual`.

      Only when all three fail does the ticket stay in Review with the existing Hold Recovery suggestions.

      | AC     | Given / when / then                                                                                                                                                                  | Guard                                         |
      | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------- |
      | AC-5.1 | Two tickets that both append a different target to `Makefile`, a job to `ci.yml` and a section to `PROJECT.md` both land in main with no person involved; each file keeps both additions. | `factory/conflict-heal.test.ts`, `m5-conflicts.test.ts`, `e2e/ui/run.mjs` (conflicts) |
      | AC-5.2 | An edit/edit conflict (both change the same line) is never auto-resolved: the heal aborts, the run's worktree, branch tip and index are as before, and the agent is asked. | `factory/conflict-heal.test.ts`, `m5-conflicts.test.ts` |
      | AC-5.3 | A heal whose re-run gate fails is undone and escalated with the gate's failure in the prompt; nothing reaches main.                                                                  | `m5-conflicts.test.ts`                        |
      | AC-5.4 | A conflicting run whose session ended and is not resumable gets a resolver run on the same branch; its successful completion merges and moves the ticket to Done.                 | `m5-conflicts.test.ts`                        |
      | AC-5.5 | `sync-worktree` on a conflicting run returns `ok: false` with a `resolution` other than `manual` whenever a layer took over, and the run's page says what happens next.                 | `m3-workflows.test.ts`, web tests             |
      | AC-5.6 | With 2 parallel slots, a ready ticket claiming `apps/x/a.ts` waits while a run that changed `apps/x/a.ts` is busy, and its card names the ticket it waits for; a claim on `PROJECT.md` alone never waits. | `ticket-overlap.test.ts`, web tests           |
      | AC-5.7 | The heal runs git in the ops container on the agent-writable worktree with the same refusals as the merge (no planted links in the git dir, no hooks run: `core.hooksPath=/dev/null`). | `factory/conflict-heal.test.ts`               |

- [x] **M6 — Calm UI: less text, simpler screens, a new Providers tab (EMB-39):**
      User feedback on 0.9.3: too much text and too complicated to use, while the theme is good. Every web surface is
      reworked without removing a function (M7 replaced that rule, and AC-6.1, 6.5 and 6.9 for the pages it merged), and Settings → Providers (`/settings?tab=providers`) is redesigned.
      Shared primitives come first (`apps/web/src/components/ui/`: `PageHeader`, `Disclosure`, `HelpHint`, `SettingRow`,
      `Switch`, `MoreMenu`, `SaveBar`; styles in `apps/web/src/ui.css`), then one ticket per surface, each with its own
      CSS file and density test, then a cleanup of orphaned CSS and the QA pass.

      **Providers tab.** Three views inside the tab, kept in the address as `view=agents|routing|sdks` (default `agents`):

      1. **Agents**: one row per CLI (Claude Code, Antigravity, Codex, Copilot, Aider) with its mark, name, one composite
      status, the CLI version, an on/off switch and at most one next-step button (Install → Sign in → none when ready).
      Expanding a row shows what the 0.9.3 card showed: description, terms and risk, sign-in and the `make …-login`
      command, the API key field, CLI maintenance (update, run in a terminal, uninstall) and the model list.
      2. **Routing** (**Agent per persona**): one row per persona with its whole route chain, an agent that cannot start
      marked, and the strength of its first model; expanding a row opens the route chain editor, and its menu edits,
      duplicates, resets or deletes the persona. **Presets** and **Suggest with AI** show what they would change, row by
      row, and only fill the draft. Two switches below say when the next agent of a chain takes over: at a usage limit,
      and when an agent fails or is not ready.
      3. **SDKs**: the project SDK toolchain list.

      A sticky `SaveBar` appears when the draft differs from the saved settings, with **Discard** and **Save**; the
      payload of `PATCH /api/factory/settings` is unchanged.

      | AC     | Given / when / then                                                                                                                                                                         | Guard                                                         |
      | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
      | AC-6.1 | Every setting, action, status and link of 0.9.3 is still reachable, at most one click (expansion, disclosure or **More**) away; the settings save payload has the same keys and values.        | view tests per surface, `conflictTimelineAndSettingsView.test.ts` |
      | AC-6.2 | The Agents view shows, per provider, exactly one status, one switch and at most one next-step button until its row is expanded; an install error, an auth warning and a stored key show on the collapsed row. | `providersView.test.ts`, `providerKeys.test.ts`               |
      | AC-6.3 | Enabling Antigravity without the risk acknowledgement expands its row and asks for it; turning off the last enabled provider is refused with a message; turning a provider off reroutes its personas as before. | `providersView.test.ts`, `removedAgent.test.ts`               |
      | AC-6.4 | A change in any Providers view shows the save bar; **Discard** restores the saved values; switching view or tab keeps the draft; saving sends one `PATCH` and hides the bar.                 | `providersView.test.ts`                                       |
      | AC-6.5 | The default view (nothing expanded) of the Providers tab has at most 50% of its 0.9.3 visible words, every other Settings tab at most 60%, and the Overview, board header, roadmap header, Git, Docker, Build outputs, Project settings, Inbox and Fleet headers at most 75%. | `*Density.test.ts` (10 surface files; baseline and budget recorded in each) |
      | AC-6.6 | No page has more than one `h1` or one primary button per view; no toolbar shows more than five actions; nav, tab, heading and button labels follow §3.6 (sentence case, no chained headings, at most three words on a button). | `uxCopy.test.ts`, `uxCopyViews.test.ts`                       |
      | AC-6.7 | No `font-size` below `0.8rem` and no hardcoded hex colour in the CSS files M6 adds, and no `fontSize` below `0.8rem` in any `apps/web/src/**/*.tsx` inline style.                         | `uxCopy.test.ts` (source scan)                                |
      | AC-6.8 | Switches, disclosures and menus are operable by keyboard alone and expose `role="switch"`/`aria-checked`, `aria-expanded` and `role="menu"`; at 390 px width no redesigned page scrolls sideways. | `uiPrimitives.test.ts`, `responsiveViews.test.ts`, `e2e/ui/run.mjs` |
      | AC-6.9 | `/settings?tab=<id>` opens the same section for all eight existing ids, and the Playwright suite passes with the selectors it used in 0.9.3.                                                 | `settingsShell.test.ts`, `e2e/ui/run.mjs`                     |

- [ ] **M7 — One attention model, one run view, local models:**
      The audit, the measurements and the tickets are in [`docs/ux/m7-audit.md`](docs/ux/m7-audit.md). All
      five phases are built: status, navigation and Home; run page and New task; tasks and review; local models; settings,
      first steps, search and notifications.

      | AC     | Given / when / then                                                                                                                     | Guard                                              |
      | ------ | --------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
      | AC-7.1 | A run has one of five statuses, the same on every page and in notifications; seen and dismissed hold on every device.                   | `run-status.test.ts`, `runs/status.test.ts`        |
      | AC-7.2 | A question is answered on Home in one click plus the answer.                                                                            | `homePage.test.ts`, `e2e/ui/run.mjs`               |
      | AC-7.3 | There are three global destinations, and every address from before M7 leads to where its page is now.                                    | `shell.test.ts`, `projectPaths.test.ts`            |
      | AC-7.4 | A run whose agent has not finished is not merged.                                                                                       | core merge tests                                   |
      | AC-7.5 | Rolling main back names the commits that go, waits for a running merge, refuses with uncommitted edits, and keeps a backup.             | `git-page/rollback.test.ts`, `gitRollbackDialog.test.ts` |
      | AC-7.6 | Every link to a run opens one page with Activity, Changes and Terminal; switching views never restarts, resizes or types into the agent. | `runPage.test.ts`, `e2e/ui/run.mjs` |
      | AC-7.7 | Activity shows a Claude Code run's turns from its session log without secrets; an unreadable log is said and the terminal opens. | `adapter-claude/src/timeline.test.ts`, `runTurns.test.ts`, `runPage.test.ts` |
      | AC-7.8 | A question or permission prompt is pinned above the message box with the CLI's own options. | `runPage.test.ts`, `e2e/ui/run.mjs` |
      | AC-7.9 | New task starts, saves or plans a task from any page, and its text survives a reload. | `newTask.test.ts`, `create-task.test.ts`, `e2e/ui/run.mjs` |
      | AC-7.10 | A task that can't start names the reason and offers its fix in place. | `newTask.test.ts`, `create-task.test.ts` |
      | AC-7.11 | Changes says above the diff whether the work can be merged, and if not why, with each check's result; Merge merges what was shown. | `changesView.test.ts`, `e2e/ui/run.mjs` |
      | AC-7.12 | A run on a model server does its work there and through its checks; no subscription login or cloud key is in any request it sends. | `local-models.test.ts`, `adapter-*/src/local.test.ts`, `e2e/ui/run.mjs` |
      | AC-7.13 | With Use only local models, no agent, review, suggested answer or plan starts on a cloud model, also when the setting can't be read. | `local-models.test.ts` |
      | AC-7.14 | A model server that is busy or away makes its runs wait with that reason; cloud slots and usage limits don't touch them. | `local-models.test.ts` |
      | AC-7.15 | Settings are Basic or Advanced, one search finds each, and every earlier `?tab=` address still opens its section. | `settingsShell.test.ts`, `e2e/ui/run.mjs` |
      | AC-7.16 | A new installation gets from sign-in to its first task by the three steps on Home alone. | `homePage.test.ts`, `e2e/ui/run.mjs` |
      | AC-7.17 | `Ctrl K` finds a task by its text and a run by what its agent said, from any page. | `search.test.ts`, `shell.test.ts`, `e2e/ui/run.mjs` |
      | AC-7.18 | Over HTTPS a browser is notified while Emberline is closed and a click opens the run; over HTTP the page offers ntfy. | `web-push.test.ts`, `notificationsSection.test.ts`, `e2e/ui/run.mjs` |
      | AC-7.19 | After 30 minutes without a person, Home counts what merged, failed, needs them or is ready since; dismissing it holds on every device. | `away/away.test.ts`, `protocol/src/away.test.ts`, `homePage.test.ts` |
      | AC-7.20 | Undoing one run's merge keeps every later merge, names conflicts without touching the main workspace, and can be brought back. | `git-page/merge-undo.test.ts`, `mergeUndoDialog.test.ts` |

- [x] **M8 — An assistant that starts the work (v0.18.0):**
      A round button on every page opens a chat with one of the owner's own agents, chosen in Settings. It answers questions
      about one project or all of them, suggests what to do next, and turns a request into tasks that the personas do. It has no
      tools of its own: core gives it the context, checks the steps it proposes against a fixed list and carries them out. Each
      message is one call of the official CLI; without a message it uses no tokens. Three parts, each useful alone:

      1. **Talk and start work**: the chat, its settings (agent, fallback, daily token limit), suggestions, and one card that
      starts the tasks of a request in a project or a group.
      2. **Follow a request**: build, browser check, merge and push run in order after one yes. Fixed rules, not a model, report a
      step that failed or needs an answer.
      3. **Deploy to an own server**: committed files over SSH into a folder, a command that starts them, and the way back when it
      fails, from the Git page and from a request. Hosting services such as Vercel may follow later.

      | AC     | Given / when / then                                                                                                                                   | Guard   |
      | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
      | AC-8.1 | Nothing starts before the owner agrees to the card, unless they turned that on; the assistant can't delete or roll back. | `core/src/assistant.test.ts`, `web/src/assistant.test.ts` |
      | AC-8.2 | A step that is not on the fixed list, or names a project or task that does not exist, is refused, whatever the model or a text it read says.            | `core/src/assistant.test.ts` |
      | AC-8.3 | No password, token or key is in a prompt of the assistant, and a project that allows only local models is never told to a cloud model.                | `core/src/assistant.test.ts` |
      | AC-8.4 | A request goes on after a restart of core, and no step of it runs twice.                                                                               | `core/src/assistant-requests.test.ts` |
      | AC-8.5 | A server changes only after a yes to that commit, server and folder; when the new version does not start, the one from before comes back.          | `core/src/deploy.test.ts`, `core/src/assistant-requests.test.ts` |
      | AC-8.6 | A server's address, user and key never reach the runner, ops, an agent or a model, and its private key never the browser.                            | `core/src/deploy.test.ts`, `core/src/assistant.test.ts` |
      | AC-8.7 | A setting changes only after the owner's press on the card that shows the old and the new value; secrets are never in the chat or a prompt, and what gives agents more access can't be proposed. | `core/src/assistant-changes.test.ts`, `web/src/assistant.test.ts` |
