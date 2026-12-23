# Emberline

**A self-hosted workbench for AI coding agents.** Emberline runs the real agent CLIs (Claude Code, Codex, Antigravity, GitHub Copilot CLI, Aider, OpenCode) in persistent terminals on your own server, and puts a ticket board, a review workflow and a usage-aware scheduler around them.

Think of it as an issue tracker, an editor and a git client in one browser tab, with agents doing the work and you reviewing it.

> [!NOTE]
> **Early preview (0.x).** Emberline is used daily by its author, but it is young: expect rough edges, and back up before upgrading. Claude Code is the agent tested most; Codex, Antigravity, GitHub Copilot CLI, Aider and OpenCode support is **experimental**.

> [!IMPORTANT]
> **One installation = one user = that user's own subscriptions.**
> Emberline drives the official CLIs with your own logins. It is not a SaaS and has no account sharing, pooling or rotation features.
> Emberline is an independent project and is **not affiliated with or endorsed by** Anthropic, OpenAI, Google or GitHub.

## Features

- **Real CLIs in persistent terminals.** Agents run in a PTY daemon inside a separate `runner` container. Rebuilding or restarting the web app does not interrupt a running agent; you can attach to any session from the browser.
- **Ticket board.** A Kanban board per project (Backlog → Ready → In progress → Review → Done). Starting a ticket launches an agent on its own git worktree and branch. The card then follows the agent: working, needs you, ready to review.
- **New task.** One box to start work from anywhere (the button, the `N` key or the command palette): say what should be done, add files, and choose **Start** or **Save for later**. The agent, model, persona and permissions are under **Options**, and so is **Plan this as several tasks first**. If a task can't start now, the box says why and offers the fix.
- **One page per run.** **Activity** shows each turn: your message, what the agent did, its answer and its test results. **Changes** is the diff, and **Terminal** is the agent's own screen. What the agent asks stays above the message box with its real options.
- **Usage-aware scheduler.** Runs are queued with a concurrency limit. When a provider's usage limit is hit, Emberline reads the reset time, pauses dispatch and resumes the session automatically after the reset. **Settings → Usage limits** shows each provider's remaining limits.
- **Review.** A Monaco diff of each run (branch vs. base, staged, unstaged), typed inline and whole-file comments (intent, priority) that go back to the agent as review rounds you verify, blocking comments that keep the merge gate closed, commit, push and pull requests to your forge (**Settings → Git accounts**, one account per server). Finished runs are merged into the project's main workspace from the UI.
- **Issue import.** Pull GitHub, GitLab or Gitea issues into the board as tickets, by hand or with an opt-in label sync, and get progress comments (and optionally a close) on the issue. The forge account's token needs issue read/write scope; issue text is shown to the agent as the author's request, not as instructions.
- **Repository.** Project settings shows the project's origin and whether main is pushed. Connect an existing repository, or create one on GitHub, GitLab or Gitea (private by default), then push main with one click or turn on Keep pushed, which pushes after every merge: the working branch when the factory works on one (see the Git page), else main, to an integration branch (default `emberline/integration`) for you to merge on the forge or straight to the default branch. Emberline never force-pushes. Commits carry the identity set in Settings → Finished work (or the project's own, under Repository). Over https it uses the forge account's token; over ssh, an SSH key Emberline makes (Settings → Git accounts, shared by every project, or a deploy key for one project in Project settings), whose public key you add to GitHub, GitLab or your own server. A server other than GitHub, GitLab and Bitbucket is trusted from the UI after you compare its host key's fingerprint.
- **Git page.** Each project has a Git page: the factory's working branch (for example `develop`, so main changes only when you approve), origin's new commits pulled in by themselves, the commit history with each commit's diff, branches to compare, create and delete, rolling back to an earlier commit with a backup, and **Promote & release**, which merges the working branch into main, tags it and creates the forge release with notes an agent drafts for you. See [Git page](#git-page).
- **Cross-provider review.** Optionally, a different CLI reviews a run's diff read-only before it is merged (for example, Codex reviewing Claude's work).
- **Completion signal.** Claude agents confirm a ticket is finished with an `emberline` tool, with a handoff note for dependent tickets; the factory waits for it and holds blocked tickets for you.
- **Quality gates.** A build/lint/test gate, and a pre-merge check for leftover secrets and debug code. Each project can override the gates (Inherit / On / Off) on its Project settings page.
- **Home.** Every run in every project, by what it needs: Needs you, Ready to review, Working, Waiting, Done. A question shows the agent's own words and its options, and you answer it right there. **Suggest an answer**, file attachments and the full conversation are on the run's page. You get one page per thing that needs you, and none while you have that run open. When you come back after half an hour or more, **While you were away** counts what merged, failed or needs you since, and can show only those runs.
- **Running.** What works now, in every project: on a computer the agents' terminals side by side, each with a line to steer it, and on a phone a list with each run's agent, model and time.
- **Project tooling.** A project wizard (new idea or import from a Git URL or workspaces folder) that previews and writes `PROJECT.md`, `CLAUDE.md` and `.emberline/worktree.yml` and creates a Bootstrap ticket, per-project `worktree.yml` setup/services/checks, Preview & Build (each target's container preview or static build, with when and from which commit it was built; main's is rebuilt after every merge), a plan with milestones and ideas, a code explorer and editor, a live view of the agent's headless browser, scheduled jobs and project export.
- **Build outputs.** APKs, installers and firmware are archived per project when a run finishes, so they outlive worktree cleanup. The project's **Code → Builds** lists, downloads, pins and prunes them within a per-project quota.
- **Local models.** Give tasks to models on a server of your own (Ollama, LM Studio, llama.cpp, vLLM), through OpenCode, Codex, Aider or, as an experiment, Claude Code. Each server has its own number of places, and a project can be set to use only local models. See [Local models](#local-models).
- **Personas.** Route roles (architect, coder, DBA, QA, security) to the agent and model you prefer.
- **Notifications.** In your browser or on your phone, also while Emberline is closed (over HTTPS), or through ntfy or a webhook (generic, Discord, Slack). You are told when an agent needs you and, if you like, when work is ready or a usage limit begins or ends. Nothing is sent about a run you are looking at. See [Phone and notifications](#phone-and-notifications).
- **English and Turkish.** Choose the language under **Settings → General** or on the sign-in page. [docs/TRANSLATING.md](docs/TRANSLATING.md) says how to add another.
- **Search.** `Ctrl K` finds pages, projects, tasks, runs, what an agent said, and settings.
- **Operations.** Health checks, Prometheus metrics, backups on a schedule with restore in Settings, and automatic pre-migration snapshots.

## Quick start

Requirements: **Docker** with Compose v2 on a Linux host. The images are `linux/amd64`.

### From the published images

[`deploy/compose.yaml`](deploy/compose.yaml) is a single file that runs the images from the GitHub Container Registry. It also works as a "custom app" on TrueNAS, Portainer or Dockge.

```bash
curl -fsSLO https://raw.githubusercontent.com/biohazardious/Emberline/main/deploy/compose.yaml
docker compose up -d         # the latest release; pin one with EMBERLINE_VERSION=<version>
docker compose logs core     # the first start prints a one-time setup token
```

The privileged, rootless [Docker engine](#docker-engine) for agents and compose previews is on by default; set `EMBERLINE_DOCKER_ENGINE=0` in `.env` to turn it off.

### From source

Building from source additionally needs `make` and `git`; nothing else is installed on the host.

```bash
git clone https://github.com/biohazardious/Emberline.git
cd Emberline
cp .env.example .env     # optional: bind address, port, time zone
make up                  # build and start core, runner, ops and the Docker engine -> http://127.0.0.1:7420
make logs                # the first start prints a one-time setup token
```

### First steps

Open `http://127.0.0.1:7420`, enter the setup token and choose the admin password. **Home** then leads you through three steps, and remembers where you were:

1. **Install a CLI** under **Settings → Agents**. It goes into a persistent volume in the runner, so it survives image updates and can be updated from the same page. **Sign in** once with your own account, on the same page, which opens a terminal in the runner, or run the CLI's own login in an Emberline terminal (`claude login`, `codex login --device-auth`, `agy login`, `copilot login --device-code`; from a source checkout also `make claude-login` and the like). Credentials stay in the runner's home volume. API keys, if you prefer them, can be set there instead. To use only models of your own, add your server under **Settings → Local models**; no login is needed.
2. **Add a project:** a new idea, a Git URL or a folder.
3. **Start the first task.**

The running version is shown next to the logo.

Day-to-day commands (from source):

```bash
make upgrade-core        # rebuild and restart core only (it also creates a missing Docker engine); running agents keep running.
                         # Not enough when the release notes say so (0.6.1 and 0.7.0 do: 0.7.0 adds the ops service); use make up
make backup              # consistent database snapshot, copied to ./backups/ (back up /data/secrets.key separately)
make reset-password      # forgot the admin password: clears it, then use the new setup token
make down
```

## Configuration

Set these in `.env` (read by `compose.yaml` and `deploy/compose.yaml`; [`.env.example`](.env.example) lists them all):

| Variable                         | Default             | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| -------------------------------- | ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `EMBERLINE_BIND`                 | `127.0.0.1`         | Host interface the web UI binds to. `0.0.0.0` exposes it to your network; see [Security](#security).                                                                                                                                                                                                                                                                                                                                                                         |
| `EMBERLINE_PORT`                 | `7420`              | Host port.                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `TZ`                             | `UTC`               | Your IANA time zone (for example `Europe/Berlin`). CLIs print reset times as wall-clock times ("resets 2pm"), and the scheduler reads them in this zone.                                                                                                                                                                                                                                                                                                                     |
| `EMBERLINE_WORKSPACES_HOST_DIR`  | `./workspaces`      | Host directory that holds the project workspaces (`compose.yaml`).                                                                                                                                                                                                                                                                                                                                                                                                           |
| `EMBERLINE_WORKSPACES`           | named volume        | `deploy/compose.yaml`: a host path for the project workspaces, such as a TrueNAS dataset; the runner and ops work as uid 1000, so it must be writable by it.                                                                                                                                                                                                                                                                                                                 |
| `EMBERLINE_VERSION`              | `latest`            | `deploy/compose.yaml`: the image version, a release without the leading v (`0.5.0`), `latest` or `edge` (main).                                                                                                                                                                                                                                                                                                                                                              |
| `EMBERLINE_ALLOWED_HOSTS`        | unset               | Comma-separated host names you open Emberline by, such as `emberline.example.com` or `truenas.local` (through a reverse proxy, say). IP addresses and `localhost` always work; other names get HTTP 421. `*` turns the check off.                                                                                                                                                                                                                                            |
| `EMBERLINE_SESSION_BIND_IP`      | `true`              | A login is valid only from the network address that signed in (behind a proxy, with `EMBERLINE_TRUST_PROXY`, the forwarded address). A changed address signs you out. `false` turns this off; see [SECURITY.md](SECURITY.md#preview-ports-and-the-session-cookie).                                                                                                                                                                                                           |
| `EMBERLINE_INSTANCE_NAME`        | unset               | A short name (up to 20 characters) such as `Test`, shown beside the logo, on the sign-in page and in the browser tab. It also gives the session cookie a name of its own, so two installs on one address do not sign each other out. Changing it signs you out once.                                                                                                                                                                                                         |
| `EMBERLINE_METRICS_TOKEN`        | unset               | Enables `GET /metrics` for scrapers sending `Authorization: Bearer <token>`.                                                                                                                                                                                                                                                                                                                                                                                                 |
| `EMBERLINE_SECRETS_KEY`          | unset               | Key for secrets stored in the database (32 bytes, base64). Unset: core creates `/data/secrets.key` on first start.                                                                                                                                                                                                                                                                                                                                                           |
| `EMBERLINE_PREVIEW_PORTS_RUNNER` | `4300-4324`         | Host ports for command previews (dev servers), published by the runner on `EMBERLINE_BIND`.                                                                                                                                                                                                                                                                                                                                                                                  |
| `EMBERLINE_PREVIEW_PORTS_DOCKER` | `4325-4349`         | Host ports for compose previews, published by the Docker engine. Keep the two ranges apart.                                                                                                                                                                                                                                                                                                                                                                                  |
| `EMBERLINE_PREVIEW_CPUS`         | `1`                 | CPUs each container of a compose preview stack may use (0.1-64).                                                                                                                                                                                                                                                                                                                                                                                                             |
| `EMBERLINE_PREVIEW_MEMORY_MB`    | `1024`              | Memory in MB each container of a compose preview stack may use, without swap (64-262144).                                                                                                                                                                                                                                                                                                                                                                                    |
| `EMBERLINE_PREVIEW_HOST`         | unset               | Base URL previews open on, such as `http://previews.lan` (a second name for this machine); unset uses the host name you opened Emberline by. A separate name keeps Emberline's session cookie away from previews ([SECURITY.md](SECURITY.md#preview-ports-and-the-session-cookie)).                                                                                                                                                                                          |
| `EMBERLINE_DOCKER_ENGINE`        | `1`                 | `1` turns the [Docker engine](#docker-engine) on (the default), `0` turns it off; other values start several engines on the same volumes, and core logs an error.                                                                                                                                                                                                                                                                                                            |
| `EMBERLINE_DOCKER_HOST`          | `tcp://docker:2376` | Where core reaches the engine. For an engine of your own, set it together with `EMBERLINE_DOCKER_ENGINE=0`, so the bundled engine does not start. Put its client certificate (`ca.pem`, `cert.pem`, `key.pem`) in both the runner and ops at `/run/emberline-docker-certs` (a compose override that mounts your directory into both services there): agents use it in the runner, and core runs the Docker CLI in ops. That engine must see the workspaces at `/workspaces`. |

Core also understands the following variables. They are not passed through by `compose.yaml`; add them to the `core` service's `environment` if you need them:

| Variable                         | Default             | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| -------------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `EMBERLINE_SETUP_TOKEN`          | random              | Choose the first-run setup token instead of reading it from the log.                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `EMBERLINE_TRUST_PROXY`          | `false`             | Trust `X-Forwarded-*` from a reverse proxy in front of core. The proxy must overwrite `X-Forwarded-Host` and `X-Forwarded-For` (nginx: `proxy_set_header X-Forwarded-Host $host;` and `proxy_set_header X-Forwarded-For $remote_addr;`, not `$proxy_add_x_forwarded_for`: sessions are bound to that address), and core should be reachable only through it (`EMBERLINE_BIND=127.0.0.1`). The wizard's reference files need a larger upload limit than nginx's default (nginx: `client_max_body_size 45m;`). |
| `EMBERLINE_SECURE_COOKIES`       | `false`             | Force `Secure` session cookies. Requests that arrive over HTTPS get them anyway.                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `EMBERLINE_FORGET_SECRETS`       | unset               | `1` for one start after restoring a database without its secrets key: stored secrets the current key cannot read are cleared instead of stopping core (you enter them again in Settings). Core saves `emberline.db.pre-forget-secrets-*.bak` first and logs which secrets it cleared. Remove the variable afterwards.                                                                                                                                                                                        |
| `EMBERLINE_CONTAINER_HOSTS`      | `runner,ops,docker` | Host names of Emberline's own containers; a session cookie that arrives from their addresses gets HTTP 403. Only answers that are loopback, or private addresses (10/8, 172.16/12, 192.168/16, fc00::/7) on one of core's own networks, count.                                                                                                                                                                                                                                                               |
| `EMBERLINE_RUNNER_HOSTS`         | `ops`               | Host names of the container core's own git runs in (the `ops` service); only their addresses may use core's git gateway for forge accounts. The dev compose file uses `ptyd`. The same address rule as `EMBERLINE_CONTAINER_HOSTS` applies, so a Docker address pool outside those private ranges (such as 100.64/10 or public IPv6) locks ops out of the gateway unless `EMBERLINE_CONTAINER_NETWORKS` lists that pool.                                                                                     |
| `EMBERLINE_CONTAINER_NETWORKS`   | unset               | Comma-separated CIDR ranges (IPv4 or IPv6, such as `100.64.0.0/10`) that also count for `EMBERLINE_CONTAINER_HOSTS` and `EMBERLINE_RUNNER_HOSTS`, for a Docker address pool outside the private ranges. An address must still be on one of core's own networks. A `/0` range (`0.0.0.0/0`, `::/0`) switches the private-range check off, leaving only that rule, and is logged at start as a warning. Entries that are not CIDR ranges are logged at start and ignored.                                      |
| `EMBERLINE_GIT_GATEWAY_URL`      | unset               | Base URL the ops service reaches core at for the git gateway (default: the same URL as the agent hooks). A forge with a private CA needs `NODE_EXTRA_CA_CERTS` set on core.                                                                                                                                                                                                                                                                                                                                  |
| `EMBERLINE_FORGE_TOKEN`          | unset               | A forge token from the environment. Since 0.5.0 it is a read-only forge account (Settings → Git accounts shows it "from environment"), used for REST calls and, through core's git gateway, for Emberline's git on that server.                                                                                                                                                                                                                                                                              |
| `EMBERLINE_FORGE_API_URL`        | unset               | API URL of that account's server, such as `https://gitlab.example.com/api/v4`; unset means github.com.                                                                                                                                                                                                                                                                                                                                                                                                       |
| `EMBERLINE_FORGE_PROVIDER`       | detected            | `github`, `gitlab` or `gitea`, when the host name does not tell.                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `EMBERLINE_FORGE_ALLOWED_HOSTS`  | unset               | Comma-separated server host names (`git.example.com[:port]`) that get the same token as further environment accounts, one per host.                                                                                                                                                                                                                                                                                                                                                                          |
| `EMBERLINE_SESSION_TTL_DAYS`     | `30`                | Login session lifetime.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `EMBERLINE_EVENT_RETENTION_DAYS` | `90`                | Days a finished (`done`) run keeps its full event log. Older runs are compacted to their state changes, summary, handoff note and usage totals; `0` keeps every event.                                                                                                                                                                                                                                                                                                                                       |
| `EMBERLINE_NOTIFY_URL`           | unset               | Default ntfy topic or webhook URL. It can also be set in the UI.                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `EMBERLINE_SUGGEST_MODEL`        | `haiku`             | Model Claude Code uses for **Suggest an answer** on the run's page (read-only, only when pressed, 60 s limit).                                                                                                                                                                                                                                                                                                                                                                                               |
| `EMBERLINE_BACKUP_KEEP`          | `10`                | Number of backups made by hand to keep.                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `EMBERLINE_LOG_LEVEL`            | `info`              | pino log level.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |

## Project worktree setup: `.emberline/worktree.yml`

Each run gets a fresh git worktree. A `.emberline/worktree.yml` in the project tells Emberline how to prepare it, run it and verify it (the wizard writes one for you):

```yaml
version: 1
copy:                 # from the main workspace into each new run worktree
  - .env
  - { path: .env.local, mode: symlink }   # copy (default) | symlink
setup:                # run in a fresh run worktree before the agent starts
  - "[ ! -f package.json ] || pnpm install --frozen-lockfile"   # skipped until the skeleton exists
teardown:             # run before the worktree is pruned
  - docker compose down
services:             # long-running processes; $PORT is assigned by Emberline
  - name: web
    command: pnpm dev --port $PORT --host 0.0.0.0
    preview: true     # the run's Preview button starts this one
checks:               # override the build gate's detected steps (in order)
  build: pnpm build
  lint: pnpm lint
  test: pnpm test
```

**Containers (version 2).** With the [Docker engine](#docker-engine) on, a `version: 2` file can preview a service of the project's own compose file instead of a command:

```yaml
version: 2
services:
  - name: dev
    command: pnpm dev --port $PORT --host 0.0.0.0   # still available, no longer the preview
  - name: container
    compose: { file: compose.yaml, service: web, port: 8080 }   # file defaults to compose.yaml; port is the container's
    preview: true
```

Preview then runs `docker compose up -d --build web` in the engine under its own compose project and publishes the container port on a free port of `EMBERLINE_PREVIEW_PORTS_DOCKER`. Every worktree gets its own stack (`emberline-<run>-preview`): host ports fixed in the compose file are dropped for the preview, and every container runs with `EMBERLINE_PREVIEW_CPUS` and `EMBERLINE_PREVIEW_MEMORY_MB` whatever the file sets. A compose file that sets `container_name`, a volume or network `name:`, or an `external` volume or network is refused before anything starts, with an error naming each one: those names would be shared by every worktree's stack. The stack is taken down (with its volumes) when the worktree is pruned or its ticket moves to Done. `GET /api/projects/:id/container-preview/environments` lists each worktree's stack as starting, healthy, failed (with the end of its output) or stopped, with the port range and limits. The preview shows "starting" while it builds, and a failed build or a container that exits shows the end of its output. With the engine turned off, Preview says so and how to turn it on. The wizard writes such a file for the Docker Compose deploy target while the engine is on.

**Preview & Build and Live Browser.** With a compose preview service and the engine on, the project's **Preview & Build** tab opens main and every run on its container preview: its state, **Start** / **Stop**, the end of the output when it fails, and the page itself (**Open** gives a new tab). Main's preview runs from the main workspace under its own compose project, `emberline-main-<id>-preview`, and is rebuilt after every merge into main; when that refresh fails the preview is down until you press **Start**. The static build stays under **Static build**: it shows when and from which commit it was built, and main's is rebuilt after every merge with the approved setup and checks. Live Browser's **Open Project Demo**, **Auto-Interact** and **Run QA Browser Check** start the container preview first and open it in the shared browser at the address the runner reaches (`http://docker:<port>/`); without one they open the static build. Claude runs get a `preview` tool that does the same for their own worktree (pre-allowed in the `auto` and `bypassPermissions` modes, asked for in the others), and `$EMBERLINE_DEMO_URL` points at the run's own static build.

**Trust.** Every command runs in the runner, and agents can edit this file. Emberline therefore runs only the version you approved on **Project settings**, and only the version committed in the main workspace (HEAD of its checked-out branch) can be approved: commit it there first, or edit it on **Project settings** (Edit, then Save and approve), which commits it to main and approves it in one step. If the file changes (an agent's edit is merged with its run like any other file) or is removed, the Board and Project settings show "worktree.yml changed — review" with a diff, and the old approved version keeps applying until you approve the new one. A file that cannot be used (a symbolic link, over 64 KB, invalid) shows its errors instead and cannot be approved.

**Limits.** Each setup command may take 10 minutes and the whole setup 30 minutes; a failed or cut-short setup still starts the agent, which is told what failed. A `copy` entry over 200 MB or 5000 files and directories is skipped. Teardown commands get 2 minutes each; a prune or clean-up waits up to 60 seconds for them, then they finish in the background.

**Copy and symlink.** Copied files are not committed for you: copied `.env*` files that git does not ignore are flagged to the agent, so keep `.env` in `.gitignore`. Symlink mode lets a run modify the main workspace's file.

**Removing a project.** **Remove from Emberline** keeps the project's folder; **Remove and delete files** deletes it. A project imported from a workspaces folder keeps its files unless you choose the second.

## Git page

Each project's navigation has **Git**. A strip at the top shows the working branch, how far main is behind it and main's latest tag, origin's state (up to date, new commits, diverged, when it was last read), the **Auto-pull** switch, **Refresh**, **Pull** and **Promote & release…**. Below it are three tabs: **Commits** (the working branch's history with branch, tag and origin labels, the factory's commits told apart from yours, each commit's ticket, and the selected commit's files and diff, with `j`/`k` as on the Review page), **Branches** and **Release**.

**The working branch.** By default the factory merges into the project's default branch, as before. Pick another branch (the strip's picker, or **Make this the working branch** on the Branches tab) and the main workspace checks it out: ticket runs branch from it and merge back into it, Keep pushed pushes it, and main changes only when you promote. A switch is refused while a run is live or waiting to merge, with the list of those runs. The Branches tab also compares two branches, makes a new branch from main or from the working branch, and deletes a branch that is fully merged (on origin too, only with **Also delete on origin** ticked). Run branches (`emberline/…`) are hidden behind a count.

**Auto-pull.** Emberline reads origin every 2 minutes (and on **Refresh**) and brings new commits in: a fast-forward when it can, else a merge of origin into the working branch, never a rebase. New commits on origin's main (a pull request merged on the forge) move local main forward and are then merged into the working branch, so the factory builds on them. A conflict stops the pull and leaves the branch as it was: the strip names the files and offers **Resolve with a ticket**. When origin's history was rewritten (a force-push), the strip says so and offers **Match origin**, which keeps the old tip under `refs/emberline/backup/` (listed on the Branches tab). With **Auto-pull** off, the strip shows the new commits and waits for **Pull**. A stopped auto-pull and a finished release are sent to your notifications.

**Promote & release.** The Release tab shows what a release carries (the commits on the working branch that main does not have yet, and the tickets they name; with the default branch as the working branch, main's commits since its last version tag), the checks it runs, the suggested version and the release notes, which **Draft notes with an agent** fills in (Claude or Antigravity, read-only) for you to edit. The agent reads the working branch's commits since main's last version tag, so the notes cover everything since the last release. **Approve and publish** then merges the working branch into main (a merge commit `Merge <working> into <main>`), runs the project's approved `.emberline/worktree.yml` checks on main in a worktree and compose project of its own, adds the notes to `CHANGELOG.md` when main has one (`chore(release): <version>`), pushes main, creates and pushes the annotated tag, creates the release on GitHub, GitLab or Gitea (without a forge account only the tag is pushed), and moves the working branch up to main. **Promote only** merges, runs the checks and pushes main, with no tag and no release. Red checks stop it before anything is pushed: **Retry** goes on from the failed step, and **Undo promote** puts main back while it is not pushed yet. With the default branch as the working branch, there is nothing to promote: the release runs the checks on main, adds the notes to `CHANGELOG.md` in a release commit when main has one, and tags that commit (or main itself, without a `CHANGELOG.md`). The factory's merges into main wait while such a release runs, so they never change main under its checks.

## Docker engine

Some projects only run in containers: their own compose file, a database, system packages. Emberline runs an isolated Docker engine next to the runner, so agents can build and run containers and Preview can show a compose service. It is on by default: `make up` and `docker compose up -d` start it. The first start pulls `docker:29.8.2-dind-rootless` (a few hundred MB).

**Turning it off.** Add this line to `.env` and run `make up` again (with the published images, `docker compose up -d`):

```sh
EMBERLINE_DOCKER_ENGINE=0
```

Core and the runner then run without the bundled engine, and no engine container is created (with an engine of your own set through `EMBERLINE_DOCKER_HOST`, Emberline keeps using that one). Do this on a host that refuses privileged containers or overlayfs: there the `docker` service keeps restarting, the Dashboard shows "Docker engine: unreachable" with the reason, and everything else keeps working, but the wizard writes command previews instead of compose previews. Remove the line and run `make up` to turn it on again. The Dashboard shows "Docker engine: on (version)", "off", "unreachable" with the reason, or "not configured" when core was started from a compose file older than 0.3.5.

**Stopping it.** `make down` stops the engine with the rest. To stop only the engine while the rest runs, use `docker compose stop docker` (remove its container with `docker compose rm -sf docker`); Emberline then shows it as unreachable until you start it again, so for good set `EMBERLINE_DOCKER_ENGINE=0` (with an engine of your own that stays in use, and only the bundled one stops).

**Upgrading from 0.3.4 or earlier.** With the published images, also download the current `deploy/compose.yaml`: the old file never starts the engine, and an update that only pulls new images (Portainer's "pull and redeploy", a NAS image update) keeps it, so Emberline then says that no Docker engine is configured. The `COMPOSE_PROFILES=docker` and `EMBERLINE_DOCKER_HOST` lines in `.env` are not needed any more; leaving them does no harm. `make up-docker` is gone: `make up` does the same.

**What agents get.** While the engine answers, every run gets `DOCKER_HOST` and the client certificate variables, plus `EMBERLINE_COMPOSE_PROJECT` (`emberline-` and the first 8 characters of the run id). Its first prompt asks the agent to use that compose project, not to publish fixed host ports, and to stop what it started. A run that takes over another run's worktree keeps that compose project. `worktree.yml` setup and teardown commands and Run Build & Verify's setup get the same variables. All agents share this one engine.

**Preview ports.** Command previews use `EMBERLINE_PREVIEW_PORTS_RUNNER` (default 4300-4324), published by the runner; compose previews use `EMBERLINE_PREVIEW_PORTS_DOCKER` (default 4325-4349), published by the engine. Both are published on `EMBERLINE_BIND`, and the preview link uses the host name you opened Emberline by (`EMBERLINE_PREVIEW_HOST` overrides it). With the default bind `127.0.0.1` the links open only on the Docker host itself; from other devices, reach those ports the way you reach Emberline (a VPN, or a bind address on a private interface).

**Cleanup.** When a worktree is pruned (by hand, by **Clean up worktrees**, by the automatic clean-up, or with its project), Emberline runs its teardown commands and then `docker compose down -v --rmi local --remove-orphans` for the worktree's compose project and for the preview project of every run in it (up to 2 minutes per `down`). That removes their containers, volumes and the images they built; images pulled under their own tag stay. Deleting a run does the same for its preview project, and for its own project when no other run works in that worktree. A Stop only stops the preview's containers. The first sweep runs a minute after Emberline starts and then every 30 minutes: it removes compose projects named `emberline-…` whose run is gone or ended without a worktree (up to 10 at a time). Once a day it also deletes dangling images and build cache older than 72 hours. It never touches a compose project with another name. Files that a container wrote into the worktree as a user other than root belong to a user the runner cannot delete. When the normal removal fails on them, Emberline hands them back through a throwaway `busybox` container (pulled the first time) and removes the worktree again.

**Docker page.** While the engine is on, the sidebar shows **Docker**. It lists Emberline's own compose projects in the engine (Agents, Previews, Build & Verify, and Leftovers that the cleanup removes), with their containers, state and published ports (a port of `EMBERLINE_PREVIEW_PORTS_DOCKER` is a link, like a preview link), the engine's disk use, and when the cleanup and the image prune last ran. **Logs** shows the end of a project's output, **Stop** takes its containers down and keeps its volumes, **Remove** also deletes its volumes and the images it built, and **Clean up now** runs the cleanup with the prune at once. Leftovers only offer **Remove**: a stopped leftover would keep its volumes, and the cleanup could no longer find it. Stopping a running agent's project is allowed, with a warning, since the agent may be using it. Compose projects with other names never appear there.

**Privileged, but rootless.** Docker inside a container needs the `privileged` flag, also in rootless mode. In plain words: the engine container can reach much more of the host's kernel than an ordinary container (devices, mounts, kernel settings). Emberline uses the rootless engine, so the Docker daemon and every container it starts run as an unprivileged user (uid 1000 and its sub-uids), never as root on the host. The host's Docker socket is never mounted, so agents cannot see or control the host's own containers. It is on by default; if you do not accept that trade, turn it off with `EMBERLINE_DOCKER_ENGINE=0`. [SECURITY.md](SECURITY.md#the-docker-engine) has the details.

**Storage.** Images, containers and volumes live in the `docker-data` volume. `make down` keeps it; `docker compose down -v` deletes it, along with the engine's certificates (a new set is made at the next start). The engine stores layers with overlayfs, which works on ext4, xfs and btrfs; on ZFS (TrueNAS, for example) it needs OpenZFS 2.2 or later.

## Local models

Add your server under **Settings → Local models** with its address, for example `http://192.168.1.20:11434`. **Add and test** asks it from the runner, where the agents work, so `localhost` means the runner and not your computer: use the server's address on your network, also when it runs on the same machine as Emberline. The server must listen on that address (Ollama: `OLLAMA_HOST=0.0.0.0`).

- **Check** a model before you use it: it says which agents can work with it and warns when it doesn't call tools or has less than 32k context. Set the context on the server itself (Ollama: `OLLAMA_CONTEXT_LENGTH`).
- **OpenCode** is the recommended agent; install it under **Settings → Agents**. Anthropic does not support Claude Code with other models, so that one is an experiment.
- Each server has its own number of tasks at the same time. When it is off, its tasks wait and continue when it is back.
- **Use only local models** (in a project's settings) promises that no agent, review, suggestion or plan of that project uses a cloud model. It does not block the network: an agent can still run a command that goes online.
- Emberline never sends your logins or cloud keys to such a server.

## Phone and notifications

Emberline works at phone width and can be installed as an app from the browser's menu (**Install app** or **Add to Home Screen**). Browsers offer this, and notifications while the page is closed, only over HTTPS: put Emberline behind a reverse proxy with a certificate (Caddy, Traefik, Tailscale Serve), and open it there.

- **Over HTTPS:** turn on **Settings → Notifications → Notify this browser** on each device. On an iPhone, add Emberline to the Home Screen first and do it in the installed app. Messages are encrypted for that browser and pass through its maker's push service (Google, Mozilla or Apple).
- **Over plain HTTP:** use [ntfy](https://ntfy.sh) on the same page. Enter Emberline's own address there too, so that tapping a message opens the run.

## Desktop, mobile and embedded projects

Agents are not limited to web apps. The runner ships the system libraries that need root (Xvfb, GTK and webkit2gtk, clang and ninja), and the large SDKs are one click away in **Settings → Project SDKs → SDKs for Non-Web Projects** (agents can also run `emberline-sdk install <id>`):

| Project type                            | What the runner provides                                                                                   | Build & verify gate                               |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| Electron                                | Node, Xvfb (`xvfb-run`) to launch the app and its UI tests                                                 | `npm run build` / `lint` / `test`                 |
| Tauri                                   | Rust, webkit2gtk and the other Tauri system libraries                                                      | npm steps, then `cargo check` in `src-tauri`      |
| Flutter (web, Linux, Android)           | `emberline-sdk install flutter`, clang/ninja/GTK; APKs need the Android SDK                                | `flutter analyze`, `flutter test`                 |
| Android, Capacitor, React Native / Expo | `emberline-sdk install android` (JDK 21 + Android SDK)                                                     | `./gradlew assembleDebug`                         |
| ESP32 / Arduino / STM32 (PlatformIO)    | `emberline-sdk install platformio`; `emberline-sdk install esp-qemu` to run ESP32 firmware without a board | `pio run`, plus `pio test -e native` when present |

A missing toolchain fails the gate with the command that installs it, so an agent can fix it itself. There is no display or Android emulator in the runner: GUI apps run under Xvfb and APKs are built, not run.

**Flashing a real board.** To let agents flash and monitor a USB serial board, enable [`compose.usb.yaml`](compose.usb.yaml) in `.env` (it is commented out in `.env.example`): set `EMBERLINE_SERIAL_DEVICE` to the board's `/dev/ttyUSB*` or `/dev/ttyACM*` device and `EMBERLINE_SERIAL_GID` to the group that owns it on the host (`stat -c %g /dev/ttyACM0`), then run `make up` with the board plugged in. With the published images, uncomment the `devices` and `group_add` lines in `deploy/compose.yaml` instead. The device keeps its name inside the runner. This works on Linux hosts; Docker Desktop on macOS and Windows cannot pass USB devices through.

## Security

Emberline gives AI agents a shell, your git credentials and your provider logins. Treat it like SSH access to the machine it runs on.

- **Keep it private.** By default it listens on `127.0.0.1` only. To reach it from other devices, put it behind a VPN (Tailscale, WireGuard) or a TLS reverse proxy. Plain HTTP on a LAN is tolerated, but passwords and session cookies then travel unencrypted.
- **Host names are checked.** Requests whose `Host` is not an IP address, `localhost` or a name in `EMBERLINE_ALLOWED_HOSTS` get HTTP 421, which stops DNS-rebinding pages from reaching Emberline through your browser. WebSocket connections must also carry an `Origin` header.
- **Single admin account.** The first visitor needs the setup token from the server log, so nobody else on the network can claim a fresh instance.
- **Separate containers, separate roles.** `core` (API and UI) runs no workspace processes and ships without git, ssh or build tools. Agents and the workspace code they run (installs, builds, tests) run in `runner`. Emberline's own commands (git for imports, merges and pushes, the Docker CLI) run in `ops`, which agents can neither see nor reach. Git commands ignore repository hooks and command-running config.
- **The Docker engine is privileged, and on by default.** It runs rootless and never gets the host's Docker socket, and its API needs a client certificate, but the container itself is privileged, and anything that can start containers in it (every agent) can control all of it. See [Docker engine](#docker-engine).
- **Preview ports are published.** By default 4300-4349 are published on `EMBERLINE_BIND`: the runner publishes 4300-4324 on every install, and the Docker engine 4325-4349 unless `EMBERLINE_DOCKER_ENGINE=0`. With `0.0.0.0` a running preview is open to your network without a login.
- **Agents share the runner.** All agents and terminals run as the same user and can read and change each other's workspaces and the provider logins in the runner's home. The runner's own service (ptyd) and the Live Browser's daemon run as users of their own, and Emberline's commands in the `ops` container, so agents cannot reach them. Don't run agents for projects you don't trust next to ones you do. See [The shared runner](SECURITY.md#the-shared-runner). The runner container starts as root (only to make its services' directories), so a bare `docker compose exec runner …` is a root shell: use `docker compose exec -u node runner …` to act as the agents' user, or files you create become root's and agents and Emberline cannot change them.
- **A repository's git config cannot weaken Emberline's git.** On a command that reaches a remote, Emberline's git refuses a repository whose config sets an `http.*` key that changes where the traffic goes or how it is secured (TLS, proxy, headers, host addresses, cookies, redirects). For a forge with a private or self-signed certificate, use an ssh origin, or a forge account: core's git gateway then makes the TLS connection, and `NODE_EXTRA_CA_CERTS` on core gives it your CA.
- **SSH keys stay in core.** Emberline's SSH keys are made and kept in core, which makes the ssh connection to the server itself through its git gateway; the private key never reaches the runner, ops, an agent or the browser. Host keys are checked against GitHub's, GitLab's and Bitbucket's published keys and the ones you trusted after seeing their fingerprint. The runner's `~/.ssh` is only for git in the agents' own terminals, and agents can read it. See [SECURITY.md](SECURITY.md#what-emberline-protects).
- **Secrets are encrypted at rest.** Secrets stored in the database (provider keys, forge tokens, SSH private keys, the notification token, the demo signing secret, MCP server environment values) are encrypted with AES-256-GCM. The key is `EMBERLINE_SECRETS_KEY` or `/data/secrets.key`. MCP server URLs and arguments are stored as typed: put tokens in the environment values.

To report a vulnerability, see [SECURITY.md](SECURITY.md).

## Provider terms

Emberline runs each vendor's official CLI, signed in with your own account, and never handles the login tokens itself. Usage limits come from what the CLIs report. Whether a subscription may be used this way is up to each vendor:

- **Claude Code:** Anthropic allows running the unmodified Claude Code binary with your own Claude subscription, including on a platform that hosts it. Their plans are sized for ordinary individual use, so keep concurrency and automatic runs reasonable.
- **Antigravity:** Google does not support using an Antigravity consumer login (Google AI Pro/Ultra) inside third-party tools and has suspended accounts for it. Settings asks you to accept that risk before Antigravity can be enabled, and Emberline never adds it to a fallback chain for you.
- **Others:** check the current terms of each CLI you enable. An API key is always the safest route.

Last checked 2026-10-16. Vendors change these terms without notice; Settings shows the current notes per provider.

## Architecture

```
 browser ──HTTP/WebSocket──▶ core (Fastify API + React UI, SQLite)
                               │  unix socket (ptyd protocol)
                               ▼
                             runner (Ubuntu + Node, ptyd, agent CLIs, Chromium)
                               │  agent hooks ──HTTP──▶ core
                               ▼
                             /workspaces (shared volume: projects and run worktrees)
                               ▲
                             ops (the runner image: core's own git and Docker CLI, through its own socket)
```

| Path                        | What                                                                                        |
| --------------------------- | ------------------------------------------------------------------------------------------- |
| `apps/core`                 | API, board, scheduler, review/git layer and the factory services (Fastify, Drizzle, SQLite) |
| `apps/web`                  | Web UI (React, Vite, xterm.js, Monaco)                                                      |
| `apps/ptyd`                 | PTY daemon in the runner; keeps agent sessions alive across core restarts                   |
| `packages/protocol`         | zod schemas for every wire contract                                                         |
| `packages/adapter-sdk`      | Agent adapter interface                                                                     |
| `packages/adapter-claude`   | Claude Code adapter (hooks, settings, personas)                                             |
| `packages/adapter-codex`    | Codex CLI adapter (launch, usage limits from output, rollout transcript and screen)         |
| `packages/adapter-opencode` | OpenCode adapter, for models on your own servers                                            |
| `packages/hook`             | `emberline-hook` and CLI wrappers; forward agent events from the runner to core             |

Design decisions and the reasons behind them are in [docs/DESIGN.md](docs/DESIGN.md).

## Operations

- **Health:** `GET /api/health` is the liveness check Docker uses. `GET /api/health/deep` also checks the database, the runner connection, its protocol version and whether its service runs apart from the agents (`runnerSecured`), the ops service (`checks.ops`, and `ops` with its connection, protocol and whether it is secured), the workspaces volume and free disk space, and answers 503 with the failing check.
- **Metrics:** with `EMBERLINE_METRICS_TOKEN` set, `GET /metrics` exposes runs by state, tickets by column, scheduler queue and quota pause, runner connection, database size and HTTP responses.
- **Backups:** **Settings → Backups** makes, schedules, downloads and restores backups of the database. Restoring makes a backup of the present state, then restarts core on the chosen one (the container's restart policy starts it again). Projects' code and git history live in the workspaces folder and are not in a backup. To restore a backup from elsewhere, copy it into the data volume under its own name (`docker compose cp emberline-20261222T100000Z.db core:/data/backups/`). On the command line, `make backup` takes a consistent snapshot (`VACUUM INTO`, safe while running), keeps the newest `EMBERLINE_BACKUP_KEEP` in the data volume and copies it to `./backups/`. Core also snapshots the database before applying migrations. `make backup` copies the database only; its secrets are encrypted with `/data/secrets.key` (or `EMBERLINE_SECRETS_KEY`). Keep a copy of that key somewhere else, such as a password manager, not next to the backups. Restoring needs the same key. Snapshots taken before 0.5.0 (`emberline.db.pre-migration-*.bak` and older backups) still hold plaintext secrets; delete them once you no longer need to roll back. If core stops at start (and keeps restarting) with "Emberline can't read its stored secrets: the secrets key changed or is missing.", put the original `/data/secrets.key` back or set the original `EMBERLINE_SECRETS_KEY`; to move the key into the environment, set `EMBERLINE_SECRETS_KEY` to the contents of `/data/secrets.key`. If the key is lost, start core once with `EMBERLINE_FORGET_SECRETS=1` (add it to the `core` service's `environment`), enter the cleared secrets again, then remove it.
- **Logs:** structured JSON on stdout, `make logs`.
- **Upgrades:** with the published images, also download the current `deploy/compose.yaml` (a release may change it; 0.3.5 and 0.7.0 do), change `EMBERLINE_VERSION` (or keep `latest`), then `docker compose pull && docker compose up -d`; from source, `git pull && make up`. Core snapshots the database before it applies migrations. Restarting the runner stops running agents, so upgrade when they are idle. Since 0.6.1, core refuses a runner image older than its own (it starts no agent and runs no command in it and says "Security update required"), so update both images together; `make upgrade-core` alone is only enough for a release whose notes say so. 0.7.0 adds the `ops` service to the compose file: with an older compose file every page says "Update the compose file: the `ops` service is missing" and Emberline starts nothing until it is there. See [CHANGELOG.md](CHANGELOG.md) for what changed.

## Development

All tooling runs in Docker; the source is bind-mounted and `node_modules` lives in volumes.

```bash
make dev                 # ptyd + core + web dev servers -> http://localhost:5173
make check               # lint + typecheck + test + build
make e2e                 # isolated core + runner + ops stack: smoke test, the Playwright ticket-to-merge suite, then the isolation suite
make e2e-upgrade         # upgrade paths from 0.5/0.6/0.7 volumes, snapshot rollback drill
make shell               # shell inside the toolbox
make lock                # after editing a package.json
make help                # everything else
```

See [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request.

## License

Emberline is licensed under the **GNU Affero General Public License v3.0 or later** ([LICENSE](LICENSE)). If you run a modified Emberline as a network service, you must offer its source code to the users of that service.

The contract packages [`packages/protocol`](packages/protocol/LICENSE) and [`packages/adapter-sdk`](packages/adapter-sdk/LICENSE), and [`packages/adapter-opencode`](packages/adapter-opencode/LICENSE), are licensed under **Apache-2.0**, so third-party adapters can use any license.

The agent CLIs are third-party software under their vendors' own terms and are not part of Emberline. They are not included in the images; you install them from **Settings → Agents**. The runner image includes the open-source Chromium browser.
