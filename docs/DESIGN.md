# Emberline design

This document explains why Emberline is built the way it is. For installation and day-to-day use, see the [README](../README.md).

## 1. Problem

A common AI coding setup ties development to one laptop: an editor with an agent plugin, code pushed to a forge, tests run in local Docker. Emberline moves that work to a self-hosted server and makes it manageable from any device, including a phone:

- Track and schedule coding work as tickets, and let agents work them.
- Survive subscription usage limits: when a usage window runs out, work resumes on its own after the reset.
- Review every change before it lands, per file and per line.
- Keep agents running while the web app itself is upgraded.

In short: an issue tracker, an editor and a git client, with AI coding agents doing the work.

### Non-goals

- SaaS hosting, billing or any shared or managed instance.
- Multiple accounts per provider, account rotation or quota pooling.
- Our own editor, terminal emulator or LLM integration.
- Replacing the forge (GitHub, GitLab, Gitea). Emberline integrates with it.

## 2. Principles

### 2.1 Real CLIs, your own logins

Agents run as the **official CLIs inside a PTY**: Claude Code, Codex, Antigravity, GitHub Copilot CLI, Aider and OpenCode. Emberline does not reimplement an agent and does not call model APIs on the user's behalf. The user logs in to each CLI once inside the runner; credentials live in the runner's home volume and never leave it.

A model on your own hardware does not change this. A local model is an **endpoint that a CLI is pointed at**, for one run: Ollama, LM Studio, llama.cpp, vLLM or another server with the same APIs. Emberline asks that server what models it has and whether one can call a tool (from the runner, where the agents are), and otherwise only the CLI talks to it. A login or cloud key never goes there.

### 2.2 One installation, one user

Emberline is self-hosted. **One installation = one user = that user's own subscriptions.** There are no account sharing, rotation or multi-account features, by design. The README and the first-run screen say so, together with a notice that the project is not affiliated with any provider.

### 2.3 Agents outlive the app

The PTY daemon (`ptyd`) runs in a separate container from the API. Upgrading or restarting core never kills a running agent; on start, core reconnects to `ptyd`, lists the live sessions and reconciles them with the database.

### 2.4 Core runs nothing in a workspace

Core is the only process with the database and the provider secrets, so it never executes workspace code. Package installs, builds, tests and CLI installs run in the runner through `ptyd`. Emberline's own git and Docker commands run in `ops`, a second container from the runner's image that agents can neither see nor reach. The core image ships without git, ssh or build toolchains. Git calls also disable repository hooks and command-running config, so a repository cannot run code with the runner's credentials.

### 2.5 Docker only

Development, tests, builds and runtime all happen in containers: one multi-stage `Dockerfile`, `compose.yaml` for self-hosting, and `compose.dev.yaml` with a `Makefile` for development. The host needs only Docker.

## 3. Architecture

### 3.1 Topology

```mermaid
flowchart LR
  Browser["Web UI (React, xterm.js, Monaco)"] -- "HTTP + WebSocket" --> Core
  subgraph CoreC["container: core"]
    Core["core: API, board, scheduler, review, factory services"] --- DB[("SQLite")]
  end
  subgraph RunnerC["container: runner"]
    PTYD["ptyd: PTY host"] --> CLI["agent CLIs"]
    CLI -- "hooks" --> Hook["emberline-hook"]
    CLI --> Browser2["headless Chromium (Playwright MCP)"]
  end
  subgraph OpsC["container: ops"]
    OPS["Emberline's own git and Docker CLI"]
  end
  Core -- "Unix socket RPC" --> PTYD
  Core -- "Unix socket RPC" --> OPS
  Hook -- "HTTP" --> Core
  CoreC --- WS[("volume: workspaces")]
  RunnerC --- WS
  OpsC --- WS
  RunnerC --- Home[("volume: runner home (settings, caches)")]
  RunnerC --- Tools[("volume: runner tools (CLIs, logins)")]
```

- **core** holds all state in SQLite and is safe to restart at any time. It mounts the runner's home and tools volumes read-only, only to show login status and installed CLI versions.
- **runner** is a generic Ubuntu developer environment with `ptyd`, Node, Python, Go, Rust, Chromium and the agent CLIs. It is rarely restarted.
- The agent CLIs are installed on demand into the `runner-tools` volume, so they survive image rebuilds and can be updated from the UI without rebuilding.

### 3.2 `ptyd`

- RPC over a Unix socket (length-prefixed JSON, validated with zod): `spawn`, `list`, `attach` (stream), `write`, `resize`, `snapshot`, `kill`.
- Each session keeps an `@xterm/headless` instance as the source of truth for the screen; `snapshot` returns the serialized screen so a reconnecting client restores instantly.
- A session's output is kept in memory only and goes with the session: it can show a password, so nothing of it is written to disk.
- It keeps a process to the folders its caller names (`confine`), with Landlock through `setpriv`. Core names them in one place for every session and command (`project-confine.ts`, from the folder it starts in), so no caller has to think of it.
- It knows nothing about tickets or agents: a generic, simple process host.

### 3.3 Agent adapters

Every provider builds a launch spec (command, arguments, environment, files) for one session:

- **Claude Code** gets a per-run settings file through `--settings` that wires every hook to `emberline-hook <event>`. The hook posts the payload with the run id and a per-run token to core, which drives the run state. MCP servers (Playwright, user-configured) are passed with `--mcp-config` and never written into the repository; their keys go in variables.
- **Other CLIs** run through a generic wrapper (`buildWrappedCliLaunchSpec` in the SDK) that reports start, completion and failure through the same hook endpoint. Its failure hook carries the end of the CLI's output and, for a CLI whose transcripts core cannot read (Codex's rollout files), the latest rate-limit record of the session transcript. A script that reads the CLI's own events (`agy-stream.mjs`, `emberline-codex.mjs`) reports each step on the way, for Activity.
- **The live browser** is one Chromium in the runner that every agent shares. All of them reach it through `emberline-browser-mcp`, which passes Playwright's tools on. For Antigravity, Codex, Copilot and OpenCode it also reports each call through the hook endpoint (Claude Code's own hooks do that), and they start `emberline-mcp --cli` for `preview` and `check_result`. An adapter says with `browserTools` whether its CLI can take them; Aider's can't. A run whose role has the browser switched off gets no tools. What the tools save goes to `.emberline/browser` in the worktree, which is never committed; only a file name with a folder in it is saved where it says.
- **The MCP servers a person added** (Settings, MCP servers) reach Codex, Copilot, Antigravity and OpenCode through one server, `emberline-tools-mcp`: core puts those of the run in `EMBERLINE_MCP_SERVERS`, and the server connects to each and serves the tools of all. So no CLI's own way to write a server down matters, and no key is on a command line or in a file. A server that does not answer is left out. Without a way to keep these CLIs from changing something elsewhere, a run that only plans gets none. Skills go into Claude Code's system prompt, and for every other CLI after the first prompt.
- **A check of the app** ends with the agent's `check_result` (`passed`, `problems` or `not_tested`, with its findings). Passed without changes finishes the task; anything else, or no browser step at all, waits for you with the findings. Files a check changed are merged only after a person was shown them (`check_left_files`, answered with `acceptFiles`), unless a person asked it to fix what it found.
- **Values for the containers** (`docker/compose-values.ts`) fill the variables of a project's compose file. Core passes them in the environment of its own `docker compose` commands in ops, never in a file, and hides them in the errors and output it stores.
- **Test accounts** (`test-accounts/store.ts`) are logins of the project's own app. The agent gets the one its task may use through the `test_account` tool, never in a prompt; the run notes only its name. Core hides the project's passwords in hook payloads and results before it stores them, and in transcripts when it reads them.
- State detection prefers hooks, then the session transcript, and uses screen parsing only where unavoidable (usage-limit banners and reset times), covered by fixture tests.
- Resume: a live PTY gets a continue prompt typed in; an ended session is restarted with the CLI's resume flag in the same worktree.
- Provider API keys are scoped to the agent that uses them: Claude gets the Anthropic key, Codex the OpenAI key, Aider the Gemini key. Antigravity uses its own Google sign-in; a route can choose the Gemini key for it instead.

Every CLI has one `ProviderAdapter` (`packages/adapter-sdk`): Claude Code and the wrapped CLIs in `adapter-claude`, Codex in `adapter-codex`, OpenCode in `adapter-opencode`. Core registers them by `AgentId` and never reads a CLI's wording itself. The adapter contract lives in `packages/adapter-sdk`, the wire schemas in `packages/protocol`. Both are Apache-2.0 so third-party adapters can use any license.

**Local models.** An endpoint (`model_endpoints`) has an address, an optional sealed key, the APIs it speaks, its models with their context size, and how many runs it takes at once. A model is stored as `local/<endpoint>/<model>`, so a route, a task and a run each say where their model runs, and no other id can mean a local one. The connection test finds out which of the APIs a model can call a tool on, and only agents that speak one of those are offered it:

| CLI         | API              | How it is pointed there                                                                                    |
| ----------- | ---------------- | ---------------------------------------------------------------------------------------------------------- |
| OpenCode    | Chat Completions | Inline configuration with one provider and a policy that denies all others (recommended)                   |
| Codex       | Responses        | Provider flags and a `CODEX_HOME` of its own                                                               |
| Aider       | Chat Completions | `OPENAI_API_BASE` and its own key; it edits through text, so it needs no tool calls                        |
| Claude Code | Messages         | `ANTHROPIC_BASE_URL` and its own `CLAUDE_CONFIG_DIR`; experimental, Anthropic supports only its own models |

Every model name a CLI uses for background work is mapped to the same local model. **Use only local models** in a project's settings applies to its agents, reviews, suggested answers, plans, release notes and the assistant. It is checked again as each one starts, and an unreadable setting counts as on.

### 3.4 Tickets and runs

Ticket columns are `backlog`, `ready`, `in_progress`, `review` and `done`. A ticket can have many runs.

People see one status for a run, everywhere and in every notification: **Needs you**, **Ready to review**, **Working**, **Waiting** (always with what for, and until when where that is known) or **Done**. Core derives it from the run, its ticket, holds, checks and usage windows (`apps/core/src/runs/status.ts`); the internal run state is never shown. A project takes the most urgent status of its runs. Work stays Ready to review until it is merged, dismissed or sent back; opening it only marks it as seen. Both facts are kept on the server.

So is the last sign of a person on any device: opening a page or using it, which the events socket reports; a page merely left open is none. After 30 minutes without one, the next ends an absence (`apps/core/src/away/service.ts`), and Home counts the runs whose status dates from it. A new absence starts where an earlier one did if that still has something to tell and was not dismissed.

A run has one page (`/runs/:id`) with three views: Activity, Changes and Terminal. Activity is a timeline of turns that core builds in one of two ways. An adapter that can read its CLI's session log offers a transcript reader (Claude Code does); core reads the log in steps, only inside the CLI's own folder, takes out secrets and skips entries it does not know. For the other CLIs the timeline comes from hooks and exit statuses, and shows no more than those say. If a log can't be read, the page says so and opens Terminal. The text of a log is untrusted: Markdown is sanitised before it is shown. Watching a terminal never resizes the agent's session.

`POST /api/projects/:id/tasks` is the only way the UI creates a task: start it now, save it, or have a product owner plan it as several. `GET /api/start-check` says which agent would take it and what stands in the way (CLI not installed, signed out, usage limit, no free slot, no local model, or a model server that is busy or does not answer).

- Starting a ticket creates a `queued` run on its own git worktree (`/workspaces/.worktrees/<project>/<id>`) and branch (`emberline/<key>-<slug>`). Plain directories run in place.
- The ticket stays `in_progress` while its run is queued, working or rate limited. A `Stop` hook moves it to `review`; a follow-up prompt moves it back.
- Marking a ticket done merges the run's branch into the project's main workspace, under a per-workspace lock.
- Runs never pull a ticket out of `done`. Deleting a ticket keeps its runs, branches and worktrees.

**The assistant** (`apps/core/src/assistant`) is a chat per project and one about all of them. Each message is one non-interactive call of an agent's CLI, or of a local model, that must answer in a fixed JSON form: words, and at most eight tasks, one feature to plan in a group, ten changes of settings or ten actions, or what it wants to look at first. The call has no tools and no session: core writes what it needs to know into the prompt from what is stored (project summary, open tasks, runs that wait, usage limits, the last messages) and starts it in an empty folder of the workspaces, where it may open no project. Claude and Copilot start without tools, Codex with each of them turned off and a read-only sandbox, a local model with every permission denied (so any model of a server will do, also one that never called a tool); Antigravity is refused each use, and Aider has none and starts in its mode for questions. A CLI that does not know one of these flags gives no answer. For Claude, **Automatic** is resolved for each message (`selectSmallModel`): the model its own list calls the fastest, else the weakest by family, else Claude's default, which also answers when the chosen model is refused. An agent that answers in another form is asked once more, then the next one is. An answer may take ten minutes, one of a local model fifteen; **Stop** ends its command, asks no other model and drops what still comes. An answer is refused as a whole when it holds an unknown kind of step, project, persona or task, or a circle. An accepted one waits on a card, and core creates the tasks with their order after the person's yes, in one transaction. Tasks for a new project name none that exists; the card holds the id, a free name and the description, and core makes the folder, its first commit and the row (`factory/blank-project.ts`) only then, before it creates the tasks. A press after a failure takes the project that is there. In the transaction that creates the tasks, the messages that led to the card move into the chat of the project (`talkBefore`), and a report of the kind `moved` takes their place. The chat of a project that uses only local models proposes none, because the new one would not be limited to them. An agent or model the person named goes with the task as its route tag, checked against what is ready when it is proposed and again on Start (`workers.ts`). Titles and messages from agents are in the prompt as information, so a text could at most talk the model into proposing something a person then reads; in the modes without a press nobody reads it first.

**The mode** (`AssistantSettings.mode`, one for all chats) says which cards wait. `plan`: all. `half_auto`: those with an action of `HALF_AUTO_ASKS` (deletions, the cleanup of Docker), each deploy, and changes of settings that delete older backups or builds, or need a secret, an empty field or a value nobody wrote. `full_auto`: only what is missing something from the person; an address the person never wrote still waits when files were read for the answer. Core decides this (`yesByMode` in `assistant/service.ts`) after the answer is stored, and goes through the same `start` as a press, with the yes the card would have sent, so every check of a press holds. The mode also goes into the prompt, so that the answer does not speak of a button. A card that Emberline adds itself, such as a fix after a browser check, follows the mode too, twice for each request. Installs that had `startWithoutAsking` on read as `half_auto`.

**Settings from the chat** (`assistant/setting-list.ts`, `assistant/changes.ts`) come from a fixed list: each entry says in plain words what it does and which wishes mean it, which values it takes, and how it is read and saved, through the same services as the pages of Settings. What is not on the list cannot be proposed, the password, backups to restore and everything that gives agents more access among it. Secrets come with the person's press only, so a change that needs one waits in every mode. They are stored where Settings stores them, never with the message; what looks like one in a typed message is replaced before it is stored (`typed-secrets.ts`). An address, a command or a checksum that the person never wrote is marked on the card. Changes are applied one after the other; the first that fails keeps the card open and says why.

**What the assistant does and looks at itself** (`assistant/actions.ts`) are two fixed lists. The model still has no tools: it names an entry and its fields. A look is read by core, with known secrets replaced and files that usually hold keys refused, and goes into the same question asked again, at most four times and within the daily token limit. The address of a running app is told to the model as it is, made with the host name of the person's request (`assistant/app-facts.ts`), and never while the app does not run. The main preview keeps the commit it was built from, so the model also hears when main has moved on. The address, login and folder of a deploy server are taken out of what a look at deploys says. An action stands on a card. The person's press carries the actions out one after the other through Emberline's own API routes, so each has the checks that a press on the page has; the first that fails keeps the card open and says why. Core sends these requests to itself in the process (`auth/inside.ts`), with a random key that is never stored and changes with every start.

**Running the app** (`runs/app-start.ts`) reads from the files of main how an app starts: `.emberline/start.sh`, a script of `package.json`, then .NET, Spring Boot, FastAPI, Flask, Go and plain pages. It runs as a command preview of main in a checkout of its own, with the port in `$PORT`. An app that answers only on `localhost` counts as failed, because no other device could open it.

**In Docker** (`assistant/in-docker.ts`) is an action of its own that never falls back to a plain command. It looks for what is missing: without a usable compose file an agent gets a task with fixed text, which the press on the card covers; with one, core picks the service and port, saves and approves `worktree.yml` through the route of Project settings, and starts the preview with `docker: true`. When the request of such a task is done, core adds a card that goes on with the start and presses it itself. It is stored with the request's last message, so after a crash it still waits there. The same follows the task that repairs an app which did not start.

**A request** (`assistant/requests.ts`, table `assistant_requests`) is what one yes on a card started: its tasks, whether the yes covers the merge, and the one place it covers a push to. It is followed without a model. On every event of its tasks or their runs, once a minute and after a start of core, each open request is looked at as it is stored: a ready task that waits for nothing and never had a run starts; a run that only a person can move on is told in the chat, once per occurrence of its attention; when all tasks are done, the push follows and then the last message. What was told is stored in one transaction with its message, so a restart repeats nothing. The completion pipeline asks for each task whether an open request covers its merge (`mergeAgreed`), and then runs all gates and merges as if the project merged by itself; where the person asked to look first (`hold`), it waits even if the project merges by itself (`mergeWaits`). The push goes through the same path as Keep main pushed, only for the commit of Emberline's newest merge, and only while repository and branch are the ones the person saw. A browser check that found problems adds a proposal of two tasks, which core writes from the findings; it always waits for a person, and its tasks join the request. Emptying the chat ends nothing; **Stop here** does.

**Deploying** (`apps/core/src/deploy`, tables `deploy_servers` and `deployments`) is done by core alone, over SSH; the runner and ops take no part. Each server has an ed25519 key pair of its own, the private half sealed like every secret and never in an answer of the API. Core signs in only to a host key a person confirmed. A project's places (name, server, folder, command, address to ask) are set by a person; prompts hold the names of the places and servers and nothing else of them. Without a name for one of several places, a deploy from the chat waits for the person in every mode. A deploy names the commit, server and folder the person saw and is refused when one of them changed.

Core reads the commit from Git's objects, checks each against its id, packs them as a tar, and starts a POSIX shell script on the server that no longer needs the connection. It works in `.emberline-deploy` in the project's folder, one deploy at a time: it unpacks the new files, saves what they replace, puts them in place, removes what an earlier deploy brought and this commit lacks, runs the command and asks the address. If a step fails it puts the saved files back and runs the command of the version before. Each step is written to files, which core reads over new connections, so a broken connection or a restart of core loses nothing. If the script itself was killed, for example because the server went down, core starts the way back once it can sign in again.

From the assistant, a request that covers a deploy gets one more card when all of it is merged. That card always waits for a person, and its deploy is linked to the message, so that the chat tells how it ended.

Files of a message are kept in `<data>/assistant-files/<message>`, and go when the message goes, or when a person deletes one under **Settings → Uploads** (`apps/core/src/uploads`), which also lists the files of tasks in `.emberline/attachments` of each project and follows no link there. Several uploads are downloaded through a link that works for five minutes, as a ZIP file that core writes while it is sent. The browser makes a small copy of each picture, which is what a model sees; core takes the text out of documents in the runner, with a limit on how much of it stands in one question. The model names files by an id core gave them, and a task gets the originals as its attachments, like files added in **New task**. A file's text is information in the prompt, like everything else there.

**Stuck runs** (`apps/core/src/runs/stuck.ts`). Once a minute core looks at each run at work: its screen, its steps, and the CPU time and I/O of the programs under it (`runs/processes.ts`, read in the runner). A program that is busy is never cut off, and only time that core watched counts. Three things are helped:

- **A program left open.** The agent waits for a server that never ends. Core ends that program alone and the turn goes on: after 2 idle minutes when OpenCode waits for it after its answer, 5 inside a running command, 20 when the agent does not say what it runs or a Docker command is open (60 for a local model that shows no step, which may still be reading its prompt). At most three times per turn.
- **A hang.** Nothing moved for 20 minutes (60 with a Docker command, or for a local model that shows no step). The agent is started again in its conversation and is told why.
- **A loop.** The last steps repeat with the same outcome: 12 times for the same command, more for reads and for commands that wait. It is started again in a new conversation, since the old one would lead it back into the loop.

After two such starts in a turn the run fails as `agent_stuck`, and the scheduler hands it on like any other failure of an agent. A run that had already handed in its result is closed as done instead. Programs that stay busy for 2 hours with nothing new to see are a person's call: the run then asks.

### 3.5 Usage-aware scheduler

- One global lane with a configurable concurrency limit (default 2, max 8). Runs waiting for input don't hold a slot.
- When any run hits a usage limit (Claude Code's `StopFailure` hook, or a limit banner on screen), the run turns `rate_limited`, a quota window opens and dispatch pauses.
- The reset time is parsed from the hook message or the screen, time-zone aware. If none can be read, Emberline retries every 15 minutes.
- At reset plus 30 to 120 seconds of jitter, rate-limited runs resume first, then the queue continues, ordered by ticket priority and age. A limit within 5 minutes of a resume reopens the same window.
- "Finish this, then stop" (`scheduler/finishing.ts`) stops dispatch while running agents go on: the queue and runs at a limit wait. Once nothing has worked for 10 seconds it tells the person, and core's next start after that switches it off.
- An almost full disk (`scheduler/disk-hold.ts`) holds back runs that have not begun: from less than 256 MB free until 512 MB are. They get their worktree only when they start. Runs that were cut off, wait at a limit or were handed over go on.
- Quota windows and scheduled jobs live in SQLite, so a core restart keeps every timer.
- The monthly cost limit (`usage/costs.ts`) closes the lanes of every agent on an API key the same way, until the month ends in core's time zone or the limit is raised. The windows are worked out from the `costs` table and never stored. A run at work is paused between two steps, so a month can end a little above its limit. Costs are estimated turn by turn from list prices (`usage/prices.ts`). Answers without a run (analyses, reviews, the assistant) count too. Work that a plan covers never waits.

- Each model server is a lane of its own with its own number of places (default 1). Its runs take none of the global slots, and a provider's usage limit does not hold them up. A server that does not answer closes its lane: its runs wait with that reason, and Emberline asks again after 30 seconds, then less and less often, at most every 15 minutes.
- A local model in a fallback chain is used only where the chain names one. A run that is not on its first choice says so.

### 3.6 Review and integration

- A Monaco diff per run (branch vs. base, staged, unstaged) with stage/unstage per file.
- Line comments are collected and sent back to the agent as one structured revision prompt.
- Commit, push and pull requests to GitHub, GitLab or Gitea. Git accounts (one per server) hold the tokens, and a token never leaves core: REST calls send it only to its own account's server, and Emberline's own git (run and main pushes, fetches, the import clone) runs in the runner without credentials against a one-time gateway URL in core, which adds the token for that one operation and repository; the runner and agents never get it. Run branches are pushed on request; the default branch is pushed only when a person clicks Push main (or the push on the Git page while the factory works on that branch), or after each merge when the project turns on Keep main pushed, and never with --force.
- Optional gates before merge: build, lint and test in the runner; a scan for leftover secrets and debug code over everything the branch changed; and a read-only review of the diff by a different provider's CLI.
- A task's run can be branched from any finished answer (`tickets/branches.ts`). At each `Stop` hook core saves a point (`runs/points.ts`): a snapshot commit of the worktree beside its HEAD, held by `refs/emberline/points/<run>` until the run is removed; the next prompt waits for it. A branch is a run in a worktree of its own at that HEAD, with the snapshot's files uncommitted, and it stands beside its original as the second of two agents (`tickets/contenders.ts`). Claude Code resumes a copy of its session log that ends at the answer (`runs/session-copy.ts`), because `--resume-session-at` is ignored outside `-p`. The copy is written in the runner with only Claude's sign-in folder open, names the new worktree in place of the old one except in signed thinking, and marks its lines `forkedFrom`, which usage does not count again. Other agents get the person's message, then the task and the conversation so far in short.
- The main workspace can be rolled back to an earlier commit of its branch (`git-page/rollback.ts`): under the merge lock, never over uncommitted edits, with the old tip kept under `refs/emberline/backup/`. One run's merge can be undone, and brought back, without touching later ones (`git-page/merge-undo.ts`): the reversal is worked out with `merge-tree` first, so a conflict never reaches the main workspace, then lands as one fast-forward commit under the same lock. What is left of a run's merges is told from the notes on the run and the branch's history (`git-page/merge-line.ts`). An undone run is not merged again until it is brought back, since git takes its old commits for merged. A project can be exported as an archive.

### 3.7 Data model

| Table                                  | Holds                                                                         |
| -------------------------------------- | ----------------------------------------------------------------------------- |
| `settings`                             | Key/value settings, including provider keys and notification config           |
| `sessions`                             | Login sessions (hashed tokens)                                                |
| `forge_accounts`                       | One forge account per server host; the token is sealed at rest                |
| `ssh_keys`, `ssh_host_keys`            | Global and per-project SSH keys (sealed) and host keys a person trusted       |
| `projects`                             | Projects, default branch, workspace path                                      |
| `project_settings`                     | Per-project settings as one JSON document (issue sync, wizard gates)          |
| `project_worktree_config`              | The approved copy of each project's `.emberline/worktree.yml`                 |
| `tickets`                              | Tickets, column, priority, position                                           |
| `ticket_dependencies`                  | `dependsOn` edges between tickets, removed with either end                    |
| `issue_tombstones`                     | Imported issues whose ticket was deleted, so label sync skips them            |
| `runs`                                 | Runs: agent, state, worktree, branch, ptyd session, agent session, routes     |
| `test_accounts`                        | Logins of a project's own app for browser checks; the password is sealed      |
| `model_endpoints`                      | Your own model servers: address, sealed key, APIs, models, places             |
| `run_events`                           | Hook, screen, transcript, user and system events per run                      |
| `run_event_compactions`                | What event retention removed from an old `done` run: tool calls, token totals |
| `quota_windows`                        | Usage-limit windows: exhausted, reset and resume times, source                |
| `costs`                                | Estimated cost of a run, or of answers without one, by month, agent, billing  |
| `scheduled_jobs`                       | Cron-style scheduled jobs                                                     |
| `review_comments`, `review_file_views` | Line comments and per-file review state                                       |
| `build_outputs`                        | Archived run deliverables (APKs, installers, firmware); they outlive the run  |
| `notification_log`                     | Paged attention occurrences, so none is paged twice                           |
| `push_devices`                         | Browsers that asked to be notified; address and secret sealed at rest         |

`apps/core/src/db/schema.ts` is the source of truth; migrations in `apps/core/drizzle` are generated from it
and append-only. `apps/core/src/db-schema.test.ts` fails when the schema and the newest migration snapshot
drift apart, or when the migrated database's tables and columns differ from the schema.

### 3.8 Authentication

- A single admin account. Its password comes from `EMBERLINE_INITIAL_PASSWORD` or from the first visitor (never one of Emberline's own containers, and only within an hour of the start or a reset), and is hashed with argon2id. Once it is set, first-run setup answers 409.
- HTTP-only session cookies (`Secure` and `__Host-` prefixed over HTTPS). Each sign-in also issues a per-login key (only its hash is stored in `sessions`), kept in the browser's local storage. Mutating API calls send it as the CSRF header, with a matching `Origin`; WebSocket upgrades send it as a subprotocol. The cookie alone authorises only GET reads. A new sign-in revokes the browser's older session. Revoking sessions also closes their WebSockets.
- Optional second step (`auth/second-step.ts`): a TOTP code or a single-use recovery code after the right password, checked before a session is issued. The secret is sealed, recovery codes are stored as hashes, and a time step is never accepted twice. A sign-in that lacks the code still counts as a try.
- `reset-password` in the core container clears the password, the second step and all sessions in the database, beside the running core. Core notices within seconds and closes the old sessions' WebSockets. While signed out, `/api/auth/state` names core's container (its short id), so the sign-in page can show the exact command.
- Emberline does not terminate TLS. Remote access is expected through a VPN or a TLS reverse proxy.

### 3.9 Repository layout

```
apps/
  core/            Fastify API, WebSocket gateway, scheduler, review, factory services, SQLite
  web/             React + Vite UI
  ptyd/            PTY host daemon
packages/
  protocol/        zod schemas and types: ptyd RPC, hook events, REST/WebSocket API
  adapter-sdk/     agent adapter interface, shared limit parsing, the generic CLI wrapper
  adapter-claude/  Claude Code (hooks, settings, personas) and the Antigravity, Copilot and Aider wrappers
  adapter-codex/   Codex CLI
  adapter-opencode/ OpenCode, for models on your own servers
  hook/            emberline-hook and the CLI wrappers
e2e/               end-to-end smoke test against an isolated stack
```

### 3.10 Stack

TypeScript everywhere in a pnpm monorepo on Node.js LTS. Backend: Fastify, node-pty, WebSockets, SQLite with Drizzle (WAL mode) and zod for every wire contract. Frontend: React, Vite, xterm.js and Monaco. Tests: Vitest, plus an end-to-end smoke test against a real core and runner.

### 3.11 Notifications and search

- **Notifications** (`notifications/service.ts`) follow the statuses of §3.2 and go to an ntfy topic or webhook and to browsers. Each occurrence is sent once per channel, a failed channel is retried alone, and a run open on some screen is not announced. Every message names the page it is about.
- **Browsers** (`notifications/web-push.ts`) get Web Push: a VAPID signature (RFC 8292) and `aes128gcm` encryption (RFC 8291) on `node:crypto`, checked against the RFC's own example. The installation's key and each browser's address and secret are sealed at rest; a browser that its push service reports gone is forgotten. The service worker shows the message and opens the run; it caches nothing.
- **Search** (`search/service.ts`) looks through tasks, runs, what was said in them, and projects in SQLite, on request; there is no index to keep up to date. The palette adds pages and settings, which only the web app knows.

## 4. Open questions

- **Plugins.** Agent adapters, forge providers, MCP bundles, templates and notifiers are built in behind interfaces. An out-of-process plugin host (JSON-RPC over stdio or a Unix socket, with a permission manifest) is planned but not designed in detail.
- **Preview environments.** Decided (0.7.x): one compose stack per worktree under the run's project name (`emberline-<run8>-preview`), host ports from `EMBERLINE_PREVIEW_PORTS_DOCKER` (moved on a collision), per-container cpu/memory caps (`EMBERLINE_PREVIEW_CPUS`, `EMBERLINE_PREVIEW_MEMORY_MB`) injected by the stdin override, compose files that fix a `container_name` or a volume or network name refused before `up`, and teardown with volumes on worktree prune or ticket Done. States (starting, healthy, failed with log tail, stopped) are `ComposePreviewEnvironment` in `packages/protocol`. Still open: a UI for the environments list.
- **Multiple users.** How several users map onto "one installation = one user", for example one runner per user.
- **Runner isolation.** All agents share one user in the runner. Per-project isolation would need separate users or containers.

## 5. Risks

- **Provider terms.** Providers' terms for automated use of subscriptions change. Emberline's value depends on them. Mitigation: always run the official CLIs, keep unattended prompting minimal and transparent, and follow policy changes. Settings shows a dated terms note with a link per provider, and several accounts per provider, account rotation and quota pooling are a non-goal (see [Non-goals](#non-goals) and 2.2) so Emberline never works around a vendor's limits.
- **Fragile detection.** CLI output and behavior change between releases. Mitigation: hooks first, transcripts second, the screen last, with fixture tests.
- **Security.** Agents run arbitrary commands. Mitigation: agents only in the runner; core runs nothing in a workspace; per-run worktrees; no Docker socket in the runner; protected default branches; scoped forge tokens.
