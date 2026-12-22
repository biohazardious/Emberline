# M7 Phase 0: audit, new homes and tickets

Checked against `189c861` (v0.10.0) on 2026-12-21, on an isolated stack with the fake agent: 3 projects, 10 runs, every
main screen at 1440×900 and 390×844. The companion prototype is [`m7-prototype.html`](m7-prototype.html); open it in a
browser. No production code changed.

"Confirmed" means seen on the running app or read in the code at the place named. Anything else says so.

## 1. Decisions needed before Phase 1

Each has a recommendation, and the prototype and tickets assume it.

| #   | Question                                    | Why it comes up                                                                                                                                                                                                              | Recommendation                                                                                                                                                                |
| --- | ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | When does **Ready to review** end?          | The brief defines it as "finished, not opened" and Done as "merged or dismissed". A run I opened but did not merge would have no status.                                                                                     | It stays Ready to review until it is merged, dismissed or sent back. Opening it only clears its "new" emphasis and its notification.                                          |
| 2   | What happens to work that merges by itself? | With the defaults, a project the factory is chaining merges a passing run and moves it to Done before anyone looks (`tickets/service.ts:1689`, `:1737`). It would never be Ready to review.                                  | Keep automatic merging. Such runs go straight to Done, and Home lists them as "Merged automatically" until seen.                                                              |
| 3   | One setting for automatic merging?          | `autoSyncToMain` and `autoMoveToDone` are separate. Merge off and move on marks a ticket Done that was never merged, which contradicts "Done means merged".                                                                  | One switch, **Merge when checks pass**. An installation with merge off and move on becomes "off", so its tickets wait in Review. This changes behaviour for that combination. |
| 4   | Web Push without HTTPS?                     | Browsers offer service workers and Web Push only on HTTPS or localhost. PWA was dropped in October for this reason (`docs/superpowers/specs/2026-10-18-attention-inbox-design.md`). On plain HTTP over a LAN it cannot work. | Build it last in Phase 5. On HTTP, Settings says it needs HTTPS and offers ntfy, which already works. Skip it if you do not plan to use HTTPS.                                |
| 5   | What does **Local only** promise?           | It can control every model Emberline starts. It cannot stop an agent's shell from calling the internet, because runs share the runner's network.                                                                             | Promise "no cloud model is used" and say in the UI that it is not a network block. A network block would be separate work on the runner.                                      |
| 6   | Approve the removals in section 5?          | They drop a capability, not only a second route.                                                                                                                                                                             | Approve all.                                                                                                                                                                  |

## 2. Problems from the brief

| Problem                                      | Result                | Evidence                                                                                                                                                                                     |
| -------------------------------------------- | --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sidebar and top bar list the same pages      | Confirmed             | `AppTopbar.tsx` has nine tabs; seven are also in `SidebarNav.tsx` under Project, two under Workspace.                                                                                        |
| Top bar overflows at 1440                    | Confirmed, worse      | New project covers Fleet, of which only "F" shows. The Settings tab is completely hidden. At 390, four tabs are hidden with no hint.                                                         |
| New project and search in both bars          | Confirmed             | The palette also opens both.                                                                                                                                                                 |
| Ten destinations always visible              | Confirmed             | Eleven when Docker is on.                                                                                                                                                                    |
| One waiting run announced in six places      | Confirmed, eight      | Inbox badge, sidebar Fleet badge, top bar Fleet badge, "need you" pill, Running list, Overview tile, Fleet group, board card.                                                                |
| Ad-hoc runs look identical                   | Confirmed             | Two different runs both read "shop-api". `SidebarRunningList.tsx:24` falls back to the project name; Fleet, the inspector and the run list do the same.                                      |
| Many ways to start work                      | Confirmed, eight      | Overview request, Start run form, Next steps, Board add, ticket drawer, Roadmap item, Roadmap generation, Ideas. Live browser and Code add two smaller ones.                                 |
| Auto-dispatch and Auto-start                 | Confirmed, four terms | Also "Start ready tickets" in Settings and "Run pipeline" in the Overview menu.                                                                                                              |
| Each surface shows a different part of a run | Confirmed             | Inspector, Fleet pane, terminal page, review page, drawer (with its own four views), Overview runs, Inbox. The inspector has no address, so it cannot be linked or reopened.                 |
| Events is not a readable story               | Confirmed             | It lists hook names and payload summaries.                                                                                                                                                   |
| Five strips above the diff                   | Confirmed             | At 390 the file list starts about 580 px down an 844 px screen.                                                                                                                              |
| "Merge gate ready" while the agent works     | Confirmed             | `reviewGate.ts` never receives the run's state. A working and a finished run show nearly the same page.                                                                                      |
| Merge is not visible in review               | Confirmed             | There is no merge control on the review page at all. Merging happens in the ticket drawer or by dragging on the board.                                                                       |
| Accept and merge on a ticket that never ran  | Confirmed             | `TicketDrawer.tsx:383` shows it whenever a ticket is not Done. Pressing it moved a Backlog ticket to Done with no work and no confirmation.                                                  |
| Switches become 44×44 circles on a phone     | Confirmed             | 38×22 at 1440, 44×44 at 390, from the minimum sizes near `ui.css:488`.                                                                                                                       |
| Overview tabs run off their card             | Confirmed             | The tab row ends at 402 px on a 390 px screen.                                                                                                                                               |
| Version mismatch                             | Confirmed             | Tag and changelog say 0.10.0. Nine `package.json` files, `server.ts:69`, `SECURITY.md` and `PROJECT.md:297` say 0.9.3. The changelog also repeats part of the 0.10.0 notes under Unreleased. |
| `index.css` still about 4,900 lines          | Confirmed, larger     | 5,688 lines.                                                                                                                                                                                 |

## 3. Problems the brief does not list

**In the core loop**

1. **A usage limit counts as "needs you"**, although the run continues by itself. The global count rose to 3 while Overview, which counts one project, said 2.
2. **A finished run is not announced in the app.** ntfy and webhooks can send "Run completed", but the count, Inbox and browser alerts leave it out.
3. **A missing CLI first looks like a question.** An Aider run on a runner without Aider asked for input with no text, and only later failed with exit code 127. The `StopFailure` event already said `aider: not found`.
4. **Opening a terminal resizes the agent's session.** `TerminalView.tsx:125` and `:167` send the browser's size to the shared session, so a phone, a Fleet pane and a desktop disturb each other. The run view must not do this.
5. **The merge route does not check whether the agent is still working** (`routes/projects.ts:956`). A clear label is not enough; the server should refuse too.
6. **Stop is offered on runs whose turn is finished** but whose session is still open.
7. **Dismissals live in one browser** (`emberline.attention.seen`), so phone and desktop disagree.
8. **Roll back can lose uncommitted work.** In Overview → Checkpoints it runs `git reset --hard` on main (`factory/checkpoints.ts:43`) without taking the merge lock. The browser asks for confirmation but does not say that uncommitted edits are lost and later merges leave the branch.

**In the interface**

9. Overview renders three sections with no visible tab (`?section=roadmap`, `automation`, `system`).
10. Light theme text is below WCAG AA (4.5:1): white on the primary button 4.1, accent text 4.0, warnings 3.5, success 4.1.
11. Touch targets on a phone are inconsistent: help buttons grow to 44 px while the menu button is 33×21, chips are 19 px high and most buttons are 24 px.
12. Home-like filters exist three times (Overview, Inbox, Fleet), each with its own scope switch.
13. The palette shows ⌘K on Linux and does not search answers.
14. Review mixes styles: "Secrets: CLEAN", "MR/PR", "Inline Diff".

## 4. Where the code or the prototype suggests a change to the brief

1. **Home expands one "Needs you" item at a time.** With every question open, four of them pushed all other work off a 1440×900 screen. The first is open and the others need one click, which still meets "one click plus the answer".
2. **A run with no changes has nothing to merge.** "Explain how the retry queue works" ends in Ready to review with **Mark done** as its action.
3. **Keep the five board columns.** Status and column are different things: a column is where I put a task, a status is what is happening. On a phone the board becomes one list with In progress first.
4. **Shells need a home.** They are not runs, so deleting the terminal page would lose them. They move to Code as **Open shell**, and stay in the palette.
5. **Activity can only be rich for Claude Code at first.** Codex, Aider, Antigravity and Copilot run through a wrapper that reports a start, one step and an exit. They get the simple version until each has its own reader.
6. **Codex accepts only the Responses API for custom providers**, and the names `ollama` and `lmstudio` are reserved ([Codex reference](https://developers.openai.com/codex/config-reference)). Emberline must use its own provider name and probe `/v1/responses`. Ollama supports it without stored conversations ([Ollama](https://docs.ollama.com/api/openai-compatibility)).
7. **Most Ollama servers will show the context warning.** Ollama defaults to 4k below 24 GiB of video memory and recommends at least 64k for coding ([Ollama](https://docs.ollama.com/context-length)). Its page names only `ollama ps` for reading the active value, so the test must be able to answer "unknown" instead of passing.
8. **OpenCode's documentation has moved to a new format** and does not state how to pass configuration for one run or ignore the global file ([OpenCode](https://opencode.ai/docs/config/)). That is a hard requirement of the brief, so the first ticket is a check against a pinned version, before any adapter code.
9. **Claude Code on a local model needs its own config folder** to stay apart from the subscription login. The transcript path check accepts only `/home/node/.claude/projects` and must be widened with care. The docs do not say whether a base URL alone could still send a saved login, so the recording-endpoint test is required, not optional.
10. **Blocking redirects covers only Emberline's own test request.** The CLI makes the later requests itself. The refusal is a guard against mistakes; `SECURITY.md` must not describe it as more.
11. **Local runs should not use the global slots.** The default is two parallel runs; one slow local run would halve cloud capacity. Local runs count only against their endpoint.

Reference products: public pages confirm herdr's four states, its "finished but not looked at" meaning and its rollup
by urgency. The tool-call folding and Simple/Advanced modes of Hermes Desktop were not in the pages found, and Ownlight
had no findable documentation. For those two the prototype follows the brief's description only.

## 5. Proposed removals (need approval)

Everything not listed here survives.

| Removed                                       | Why                                                             | What remains                                |
| --------------------------------------------- | --------------------------------------------------------------- | ------------------------------------------- |
| Fleet layouts 2×2, 2×1, 1×1 and thumbnails    | The grid can fit itself to the screen                           | **Watch several** on Home                   |
| Prompting several runs at once                | Rarely right for different tasks, and it types into live agents | A message to each run                       |
| Routing presets All high, All medium, All low | They overwrite every persona at once; auto-match is safer       | Auto-match and Multi-provider split         |
| Next steps cards and their persona buttons    | Generic advice that starts runs from Overview                   | Persona in the composer; readiness in Tasks |
| Example prompts                               | Not about the open project                                      | First-run checklist                         |
| Separate "move to Done" setting               | See decision 3                                                  | One merge switch                            |
| `personaAgents`, `personaModels`              | Deprecated copies of `personaRoutes`                            | `personaRoutes`                             |

## 6. Inventory

**Keep**: stays where it is. **Move**: new home. **Merge**: becomes part of another surface. **Default**: no longer
asked, a good value is used. **Remove**: see section 5, or a second route to something that stays.

### Shell and global

| Item                                               | Verdict               | New home                                                    |
| -------------------------------------------------- | --------------------- | ----------------------------------------------------------- |
| Sidebar navigation                                 | Keep, reduced         | Home, Projects, Settings, and the open project's four pages |
| Top bar tabs, New project, search, theme, Sign out | Remove (second route) | Sidebar; Settings for theme and Sign out                    |
| "Need you" pill, Inbox badge, Fleet badges         | Merge                 | One count beside Home                                       |
| Runner state                                       | Move                  | Shown only when lost; details in Settings                   |
| Project switcher                                   | Merge                 | Projects in the sidebar                                     |
| New project                                        | Move                  | Projects → **Add project**                                  |
| Prune worktrees, Remove project                    | Move                  | Code → Worktrees; Project settings                          |
| Running list, slots, provider telemetry            | Merge                 | Home; Settings → Usage limits                               |
| Six system banners                                 | Merge                 | One line, the most urgent first                             |
| Command palette                                    | Keep                  | Adds tasks, runs, answers and settings                      |

### Overview, Inbox and Fleet

| Item                                                              | Verdict               | New home                                                      |
| ----------------------------------------------------------------- | --------------------- | ------------------------------------------------------------- |
| Status tiles, run list, category chips, run search                | Merge                 | Home groups; palette for search                               |
| Run actions: Review, Inspect, Resume, Stop, Cancel, Prune, Remove | Merge                 | Run view: one primary action, the rest in More                |
| Request box, attachments, Auto-dispatch                           | Merge                 | Composer                                                      |
| Start run form: persona, template, agent, model, permission mode  | Merge                 | Composer → Options                                            |
| Next steps, Example prompts                                       | Remove                |                                                               |
| Preview and build                                                 | Move                  | Run → More; Code → Builds for main                            |
| Live browser tab                                                  | Move                  | Code → Browser, and the run that opened it                    |
| Worktrees and Sync to main                                        | Move                  | Code → Worktrees; **Merge** in the run                        |
| Checkpoints, Roll back                                            | Move                  | Git → Commits, **Roll back main to here**, with confirmation  |
| Run pipeline                                                      | Merge                 | **Start ready tasks automatically** in Tasks                  |
| Open code, Open board, Open PROJECT.md                            | Remove (second route) | Project pages; file in Code                                   |
| Download archive                                                  | Move                  | Code → More                                                   |
| Open shell, Open Claude, terminal list                            | Move                  | Code → **Open shell**; a new task for Claude                  |
| Scheduled jobs, Budget                                            | Move                  | Project settings                                              |
| Hidden `?section=` pages                                          | Remove (second route) | Redirect                                                      |
| Inbox items, Answer dialog, suggested answer                      | Merge                 | Home and the run's pinned question                            |
| Hold recovery, Resume, Dismiss                                    | Merge                 | "Needs you" options; Run → More                               |
| Inbox filters, project scope, notices, browser alerts             | Merge                 | Project filter on Home; system line; Settings → Notifications |
| Fleet Live, Queued, History, project scope                        | Merge                 | Home groups                                                   |
| Fleet grid                                                        | Merge                 | Home → **Watch several**, wide screens only                   |
| Clean up finished, Stop all                                       | Move                  | Home → More, with confirmation                                |
| Bulk prompt, thumbnails, layouts                                  | Remove                |                                                               |

### Tasks (Board, Roadmap, Ideas)

| Item                                                               | Verdict               | New home                                             |
| ------------------------------------------------------------------ | --------------------- | ---------------------------------------------------- |
| Five columns, drag and drop, ticket keys, dependencies, priority   | Keep                  | Tasks → Board                                        |
| Add form with persona                                              | Merge                 | Composer → **Save for later**                        |
| Auto-start                                                         | Merge                 | **Start ready tasks automatically**                  |
| Filter, persona chips, Live                                        | Merge                 | One filter field                                     |
| Select and bulk actions                                            | Move                  | Tasks → More                                         |
| Import issues, Export CSV, Export JSON, Seed backlog               | Move                  | Tasks → More                                         |
| Project settings, Demo and status, Open PROJECT.md in More         | Remove (second route) |                                                      |
| Drawer: title, description, column, priority, dependencies, delete | Keep                  | Drawer, only for tasks that have not started         |
| Drawer: Agent section, stage prompts, templates, hand off          | Merge                 | Composer and Run → More                              |
| Drawer: Review, Terminal and Events views, History                 | Merge                 | The run                                              |
| Accept and merge                                                   | Merge                 | **Merge** in the run, only when it can be merged     |
| Move to Done without merging                                       | Keep                  | Task → More, with a clear label                      |
| Milestones, items, progress, Run milestone, model per item         | Move                  | Tasks → Plan                                         |
| Generate roadmap (instant or by agent)                             | Move                  | Tasks → Plan, and "Plan this as several tasks first" |
| Ideas, focus topic, categories, add as task                        | Move                  | Tasks → Plan                                         |

### Run (inspector, terminal page, review)

| Item                                                      | Verdict               | New home                                           |
| --------------------------------------------------------- | --------------------- | -------------------------------------------------- |
| Inspector dock, terminal page, review page                | Merge                 | `/runs/:id`, views Activity, Changes, Terminal     |
| Events                                                    | Merge                 | Activity; raw events in More → **Event log**       |
| Message, Resume, Stop, hand off, templates                | Merge                 | Composer below the run; More                       |
| Merge gate banner, secrets, hygiene, critic results       | Merge                 | One verdict and one expandable check summary       |
| Diff, file tree, line comments, viewed, blocking comments | Keep                  | Changes                                            |
| Branch, Unstaged and Staged scope                         | Merge                 | All changes, Since my last review; staging in More |
| Request changes                                           | Keep                  | Replaces Merge as primary once there is a comment  |
| Commit, stage all, push, create PR, Compare               | Move                  | Changes → More                                     |
| Start critic, preview server                              | Move                  | Changes → More                                     |
| Artifacts, build outputs of the run                       | Merge                 | Activity, on the turn that produced them           |
| Dock live terminal                                        | Remove (second route) | Terminal view                                      |
| Shortcut buttons (three)                                  | Merge                 | One entry in More, and `?`                         |
| Inline or side-by-side                                    | Keep                  | Changes; always unified on a phone                 |

### Code, Git, outputs, browser, Docker, projects

| Item                                                                           | Verdict | New home                                                       |
| ------------------------------------------------------------------------------ | ------- | -------------------------------------------------------------- |
| File tree, editor, tabs, upload, create, delete, target                        | Keep    | Code                                                           |
| Ask agent about a file                                                         | Merge   | Opens the composer with the file attached                      |
| Build outputs: collect, download, pin, copy path, delete                       | Move    | Code → Builds                                                  |
| Live browser: address, view, tools, console, activity                          | Move    | Code → Browser                                                 |
| Start playtest, Run QA check, Fix error                                        | Merge   | Open the composer with the text prepared                       |
| Git: Commits, Branches, Release, pull, auto-pull, Match origin                 | Keep    | Git; "Cut release" in More is a second route and goes          |
| Repository, push target, deploy key, identity, worktree config, Remove project | Keep    | Project settings                                               |
| Project gates: switches plus a second "Gate inheritance" table                 | Merge   | One row per check: Use default, On, Off                        |
| Docker page                                                                    | Move    | Settings → Advanced → Docker; a line where it blocks a preview |
| New project wizard and import                                                  | Keep    | Projects → **Add project**                                     |

### Settings

Tab addresses stay valid. "Basic" is what a daily user needs; everything else is Advanced.

| Setting                                                        | Verdict | New home or default                                                  |
| -------------------------------------------------------------- | ------- | -------------------------------------------------------------------- |
| Theme                                                          | Keep    | Basic                                                                |
| Default agent                                                  | Keep    | Basic → Agents                                                       |
| Agents: on/off, install, sign in, update, API keys, models     | Keep    | Basic → Agents; model lists Advanced                                 |
| Antigravity terms                                              | Keep    | Shown when it is switched on                                         |
| Parallel runs                                                  | Keep    | Basic → Usage limits; 1 to 8 instead of the four buttons             |
| Usage, resume now                                              | Keep    | Basic → Usage limits                                                 |
| When a limit is reached: new runs, running runs                | Merge   | Basic, one choice: Wait or Continue on another agent                 |
| Persona routes and presets                                     | Move    | Advanced → Routing                                                   |
| Start ready tickets                                            | Merge   | The switch in Tasks                                                  |
| Pull from backlog                                              | Move    | Advanced; stays off                                                  |
| Merge finished work, Move verified tickets                     | Merge   | Basic: **Merge when checks pass**                                    |
| Build gate, diff audit, secret guard, completion signal        | Move    | Advanced → Checks; stay on                                           |
| Cross-provider review                                          | Keep    | Basic → Checks; stays off                                            |
| Auto-resolve additive conflicts, serialize overlapping tickets | Default | On; the switch stays in Advanced                                     |
| Parallel tickets per project, daily run budget, ticket depth   | Move    | Advanced → Limits (2, 40, 3)                                         |
| Build outputs archive                                          | Move    | Advanced (5 GB)                                                      |
| Commit identity                                                | Keep    | Basic                                                                |
| MCP servers (6 built in), skills (4 built in)                  | Move    | Advanced; one Access field instead of eight buttons each             |
| Forge accounts                                                 | Keep    | Basic → Git accounts                                                 |
| Webhooks and ntfy, event switches                              | Keep    | Basic → Notifications: Needs you, Ready to review; the rest Advanced |
| SSH key                                                        | Keep    | Basic → Git accounts                                                 |
| Trusted host keys, project SDKs                                | Move    | Advanced                                                             |
| Updates, GitHub token                                          | Keep    | Basic; token Advanced                                                |
| Password, Sign out                                             | Keep    | Basic → Account                                                      |
| Model endpoints                                                | New     | Basic → Agents → Local models                                        |

### Addresses that redirect

| Old                                              | New                                                                |
| ------------------------------------------------ | ------------------------------------------------------------------ |
| `/inbox`, `/fleet`, `/?section=runs`             | `/`, `/?view=watch` for Fleet                                      |
| `/projects/:id/board`, `/projects/:id/roadmap`   | `/projects/:id/tasks`, `…/tasks?view=plan`                         |
| `/projects/:id/outputs`, `/projects/:id/browser` | `/projects/:id/code?view=builds`, `…?view=browser`                 |
| `/runs/:id/review`                               | `/runs/:id?view=changes`                                           |
| `/terminals/:id`                                 | `/runs/:id?view=terminal`, or the shell in Code when it has no run |
| `/docker`                                        | `/settings?tab=docker`                                             |
| `/?section=roadmap`, `automation`, `system`      | Tasks → Plan, Project settings, Settings → Usage limits            |

## 7. Tickets

One concern each, in order. "After" names what must land first. Every phase ends with before and after screenshots, the
list of what was removed, and a stop for approval.

### Phase 1: attention, navigation, Home

| Ticket | Scope                                                                                                                              | After        |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------- | ------------ |
| 1.1    | `RunStatus` contract in `packages/protocol`: five statuses, reason, action, "waiting for what, until when", and rollup by urgency  |              |
| 1.2    | Core derives it from the run, its ticket, holds and quota windows; a usage limit is Waiting                                        | 1.1          |
| 1.3    | Persist "seen" and "dismissed" (new migration); a watched run counts as seen                                                       | 1.2          |
| 1.4    | A missing CLI fails at once with its reason                                                                                        | 1.2          |
| 1.5    | Notifications follow the status: Needs you, Ready to review; nothing for the run on screen                                         | 1.3          |
| 1.6    | Server-side merge guard: refuse while the agent works, and for a task that never ran                                               | 1.2          |
| 1.7    | Ad-hoc runs get a title from the first line of their prompt                                                                        |              |
| 1.8    | Status mark and label component; replace `RunStatePill`                                                                            | 1.1          |
| 1.9    | New sidebar and phone bar; delete the top bar tabs                                                                                 | 1.8          |
| 1.10   | Home with the five groups and answering in place; delete Inbox and Overview's Runs                                                 | 1.3, 1.9     |
| 1.11   | **Watch several**; delete Fleet                                                                                                    | 1.10         |
| 1.12   | Overview's remaining parts to interim homes in Code and Project settings; delete Overview                                          | 1.10         |
| 1.13   | Redirects, with a test per old address                                                                                             | 1.10 to 1.12 |
| 1.14   | Rewrite `PROJECT.md` §3.6 and the copy and density tests to the new rule                                                           | 1.9          |
| 1.15   | Switches, help buttons and light theme contrast                                                                                    |              |
| 1.16   | One source for the version, with a CI check of tag, changelog, packages and UI                                                     |              |
| 1.17   | **Roll back main** moves to Git → Commits: says what will be lost, takes the merge lock, refuses while there are uncommitted edits |              |

### Phase 2: run view and composer

| Ticket | Scope                                                                                                      | After       |
| ------ | ---------------------------------------------------------------------------------------------------------- | ----------- |
| 2.1    | Timeline contract in `packages/protocol`: turn, step, answer, test result, product, with size caps         |             |
| 2.2    | Optional versioned transcript reader on `ProviderAdapter`                                                  | 2.1         |
| 2.3    | Claude Code reader: incremental, path-checked, secrets removed, unknown entries skipped; recorded fixtures | 2.2         |
| 2.4    | Simple timeline from hooks and exit status for the other CLIs                                              | 2.1         |
| 2.5    | `/runs/:id` with header, three views and one primary action                                                | 1.8         |
| 2.6    | Activity view with sanitised Markdown                                                                      | 2.3 to 2.5  |
| 2.7    | Terminal view that never resizes a session it is only watching                                             | 2.5         |
| 2.8    | Pinned question with real options and suggested answer; message box                                        | 2.5         |
| 2.9    | Unreadable transcript: say so and open Terminal                                                            | 2.6         |
| 2.10   | Composer: text, attachments, project, Options, Start, Save for later; `N` and palette                      |             |
| 2.11   | "Can't start" reasons with a fix in place                                                                  | 2.10        |
| 2.12   | "Plan this as several tasks first"                                                                         | 2.10        |
| 2.13   | Drafts survive reloads; connection state shown only when lost                                              | 2.8, 2.10   |
| 2.14   | Delete inspector, terminal page, Start run form, request box, Next steps                                   | 2.5 to 2.10 |

### Phase 3: review and tasks

| Ticket | Scope                                                                   | After      |
| ------ | ----------------------------------------------------------------------- | ---------- |
| 3.1    | Merge verdict computed in core: can it merge, and if not, why           | 1.6        |
| 3.2    | Changes view: verdict, **Merge** or **Request changes**, More           | 2.5, 3.1   |
| 3.3    | Check summary, failures open                                            | 3.2        |
| 3.4    | "Since my last review" scope; store the reviewed commit (new migration) | 3.2        |
| 3.5    | Phone: file list, then one file                                         | 3.2        |
| 3.6    | Delete the old review page and its strips                               | 3.2 to 3.5 |
| 3.7    | Tasks → Board with statuses; one filter; the automatic-start switch     | 1.8        |
| 3.8    | Tasks → Plan: milestones and ideas; delete Roadmap                      | 3.7        |
| 3.9    | Drawer only for tasks that have not started; others open their run      | 3.7        |
| 3.10   | One **Merge when checks pass** setting, with migration                  | 3.1        |
| 3.11   | Builds and Browser in Code and on the run; delete both pages            | 2.6        |
| 3.12   | Playwright: the full loop on desktop and phone                          | 3.6, 3.9   |

### Phase 4: local models

| Ticket | Scope                                                                                                                      | After    |
| ------ | -------------------------------------------------------------------------------------------------------------------------- | -------- |
| 4.1    | Check a pinned OpenCode: per-run config, ignoring the global file, events, permissions, resume, licence. Report before 4.6 |          |
| 4.2    | Model endpoints: table, sealed key, address rules, `SECURITY.md`, `DESIGN.md` §2.1                                         |          |
| 4.3    | Connection test from the runner: reachable, models, tool call, context, which APIs; explains localhost                     | 4.2      |
| 4.4    | Settings → Local models                                                                                                    | 4.3      |
| 4.5    | Fake model server that records every header and request, for tests                                                         |          |
| 4.6    | OpenCode adapter package                                                                                                   | 4.1, 4.2 |
| 4.7    | One lane and limit per endpoint, outside the global slots; unreachable means Waiting with backoff                          | 4.2      |
| 4.8    | Local models in route chains, off by default; the run shows a switch                                                       | 4.7      |
| 4.9    | **Local only** per project for agent, critic, suggested answer and planning; refuses when unsure                           | 4.8      |
| 4.10   | Codex on a local endpoint with its own `CODEX_HOME`, only when `/v1/responses` works                                       | 4.5, 4.7 |
| 4.11   | Aider on a local endpoint                                                                                                  | 4.5, 4.7 |
| 4.12   | Claude Code on a local endpoint, marked Experimental and unsupported by Anthropic; every model alias mapped                | 4.5, 4.7 |
| 4.13   | Tokens and speed on local runs                                                                                             | 4.6      |
| 4.14   | Playwright: a ticket through its checks with no cloud model request                                                        | 4.6, 4.9 |

### Phase 5: settings, first run, finish

| Ticket | Scope                                                                             | After      |
| ------ | --------------------------------------------------------------------------------- | ---------- |
| 5.1    | Basic and Advanced with one search; all old tab addresses work                    |            |
| 5.2    | Move settings as in section 6; one row per project check                          | 5.1        |
| 5.3    | Docker into Settings; delete its page                                             | 5.1        |
| 5.4    | First-run checklist: connect an agent or local model, add a project, start a task | 4.4, 5.1   |
| 5.5    | Palette searches tasks, runs, answers and settings                                | 2.3        |
| 5.6    | Installable app and Web Push, only over HTTPS (decision 4)                        | 1.5        |
| 5.7    | Remaining `index.css` into surface files; delete unused rules                     |            |
| 5.8    | README, `PROJECT.md`, `DESIGN.md`, `TESTING.md` and screenshots                   |            |
| 5.9    | Accessibility pass at 390 and 1440, both themes, keyboard only                    | 5.2 to 5.5 |

## 8. Further gaps, ranked (not planned)

1. **Undo one merge** from the run. Today Roll back moves the whole of main back to an earlier commit.
2. **"While you were away"**: what merged, failed and waits since the last visit. Built after v0.12.0.
3. **Fix a failed check with one click**, sending its output back to the agent.
4. **Edit a queued message** before the agent reads it.
5. **Compare two attempts** at the same task by different agents.
6. **Quiet hours** for notifications.
7. **Tokens and cost per task**, not only per provider.
8. **Reuse an earlier task** as a template.
9. **Comment on an image** or preview screenshot.
10. **Restore a backup** from the UI.

## 9. The prototype

It covers Home, the run (Activity, Changes, Terminal), the composer and Tasks (Board, Plan), with 3 projects and
12 runs: a question, a permission, a merge conflict, a failed start, a usage limit and a dependency among them. Code,
Git, Project settings and Settings are placeholders.

- One visual rule: the ember colour means "needs you" or the one primary action. All other statuses are neutral and told apart by shape and word.
- Checked at 1440 and 390 px in both themes: no sideways scrolling, text contrast at least 4.5:1, no button under 24 px, and answer, review and merge complete at both widths.
- It does not test real transcripts, real diffs, screen readers or a physical phone.
