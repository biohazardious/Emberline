# Guide

How the larger parts of Emberline work. The [README](../README.md) is the place to start, and **Help** in Emberline explains the everyday use.

- [Git page](#git-page)
- [Checks before a merge](#checks-before-a-merge)
- [Issues and pull requests](#issues-and-pull-requests)
- [Docker engine](#docker-engine)
- [Local models](#local-models)
- [Phone and notifications](#phone-and-notifications)
- [Desktop, mobile, embedded, Java, .NET and Python projects](#desktop-mobile-embedded-java-net-and-python-projects)

## Git page

Each project's navigation has **Git**. A strip at the top shows the working branch, how far main is behind it and main's latest tag, origin's state (up to date, new commits, diverged, when it was last read), the **Auto-pull** switch, **Refresh** and **Pull**. Below it are three tabs: **Commits** (the working branch's history with branch, tag and origin labels, the factory's commits told apart from yours, each commit's ticket, and the selected commit's files and diff, with `j`/`k` as on the Review page), **Branches** and **Release**.

**The working branch.** By default the factory merges into the project's default branch, as before. Pick another branch (the strip's picker, or **Set working branch** on the Branches tab) and the main workspace checks it out: ticket runs branch from it and merge back into it, Keep pushed pushes it, and main changes only when you promote. A switch is refused while a run is live or waiting to merge, with the list of those runs. The Branches tab also compares two branches, makes a new branch from main or from the working branch, and deletes a branch that is fully merged (on origin too, only with **Also delete on origin** ticked). Run branches (`emberline/…`) are hidden behind a count.

**Auto-pull.** Emberline reads origin every 2 minutes (and on **Refresh**) and brings new commits in: a fast-forward when it can, else a merge of origin into the working branch, never a rebase. New commits on origin's main (a pull request merged on the forge) move local main forward and are then merged into the working branch, so the factory builds on them. A conflict stops the pull and leaves the branch as it was: the strip names the files and offers **Resolve with a ticket**. When origin's history was rewritten (a force-push), the strip says so and offers **Match origin**, which keeps the old tip under `refs/emberline/backup/` (listed on the Branches tab). With **Auto-pull** off, the strip shows the new commits and waits for **Pull**. A stopped auto-pull and a finished release are sent to your notifications.

**Releases.** The Release tab shows what a release carries (the commits on the working branch that main does not have yet, and the tickets they name; with the default branch as the working branch, main's commits since its last version tag), the checks it runs, the suggested version and the release notes, which **Draft notes** fills in (Claude or Antigravity, read-only) for you to edit. The agent reads the working branch's commits since main's last version tag, so the notes cover everything since the last release. **Approve and publish** then merges the working branch into main (a merge commit `Merge <working> into <main>`), runs the project's approved `.emberline/worktree.yml` checks on main in a worktree and compose project of its own, adds the notes to `CHANGELOG.md` when main has one (`chore(release): <version>`), pushes main, creates and pushes the annotated tag, creates the release on GitHub, GitLab or Gitea (without a forge account only the tag is pushed), and moves the working branch up to main. **Promote only** merges, runs the checks and pushes main, with no tag and no release. Red checks stop it before anything is pushed: **Retry** goes on from the failed step, and **Undo promote** puts main back while it is not pushed yet. With the default branch as the working branch, there is nothing to promote: the release runs the checks on main, adds the notes to `CHANGELOG.md` in a release commit when main has one, and tags that commit (or main itself, without a `CHANGELOG.md`). The factory's merges into main wait while such a release runs, so they never change main under its checks.

## Checks before a merge

With **Build and test before a merge** on (the default), Emberline builds and tests a task's work in its own folder when its agent says it is done. A failure goes back to the agent once; if it fails again, the task waits for you.

What happens after that depends on who started the task:

- **Automatic start.** With **Start ready tasks automatically** on and more Ready tasks on the board, or after the assistant or a plan started the work, a task whose checks pass is merged by itself if **Merge when checks pass** is on.
- **You started it.** The task is built and tested in the same way, and a failure goes back to its agent, but it is never merged by itself: it waits in Review until you press **Merge**. A stop in the middle of a conversation, where the agent has not said that it is done, is not checked.

## Labels

A task can have up to ten labels, such as `bug` or `later`. Type them in the task's details, with **Add label** at the top of its page once an agent has worked on it, or under **Options** in New task; the labels the project uses already are offered there. **Select tasks** in the menu of the board gives a label to several tasks at once or takes it away. **Filter** on the board then shows only the tasks with one label, those of imported issues included. Labels sort the board for you: agents are not told about them, and they change nothing on the issue.

## Issues and pull requests

**Issues.** Pull GitHub, GitLab or Gitea issues into the board as tickets, by hand or with an opt-in label sync, and get progress comments (and optionally a close) on the issue. The forge account's token needs issue read/write scope; issue text is shown to the agent as the author's request, not as instructions.

**The project's repository.** Project settings shows the project's origin and whether main is pushed. Connect an existing repository, or create one on GitHub, GitLab, Gitea or Azure DevOps (private by default), then push main with one click or turn on Keep pushed, which pushes after every merge: the working branch when the factory works on one (see [Git page](#git-page)), else main, to an integration branch (default `emberline/integration`) for you to merge on the forge or straight to the default branch. Emberline never force-pushes. Commits carry the identity set in Settings → Finished work (or the project's own, under Repository). Over https it uses the forge account's token; over ssh, an SSH key Emberline makes (Settings → Git accounts, shared by every project, or a deploy key for one project in Project settings), whose public key you add to GitHub, GitLab or your own server. A server other than GitHub, GitLab and Bitbucket is trusted from the UI after you compare its host key's fingerprint.

**A pull request for finished work.** With **Open a pull request for finished work** in the project's settings, under Repository, Emberline merges nothing by itself in that project. Once a task's checks have passed it pushes the branch and opens a pull request against the branch the factory works on, also for a task you started yourself. More work on the same task goes to the same pull request. The task waits in Review; when the pull request is merged on the Git server, which Emberline looks at every 5 minutes, it pulls main (with Auto-pull on), moves the task to Done and starts what waited for it. As long as the merged work cannot be pulled, or with Auto-pull off until you pull it, the task stays in Review and Emberline tells you once. If the push or the pull request does not work, the task waits for you with the reason and **Try again**.

**Azure DevOps and TFS.** Under **Settings → Git accounts**, choose **Azure DevOps / TFS** for a server of your own (Azure DevOps Server, or Team Foundation Server 2017 and later, for its Git repositories) or for dev.azure.com. Enter the address up to the collection, such as `https://tfs.example.com/tfs/DefaultCollection`, and a personal access token. Cloning, pushing, pull requests with their state and build, and creating a repository in a project work as with the others. Connect the project with its https address: Emberline's ssh keys are of a kind these servers don't take. Work items can't be imported, and there are no release pages, so a release ends with its tag. When the server refuses every token, look whether Basic Authentication is turned on in its IIS: personal access tokens don't work with it. A server with a certificate of its own needs [that certificate](CONFIGURATION.md#custom-certificates) too.

## Analysis

An analysis looks a whole project over. Its scans use no tokens; for the other topics an agent reads the code. Two things are set in the project's settings, under Analysis:

- **Analyze by itself** starts one regularly: every day, on weekdays, every week, every month, or by a cron expression, once an hour at most. It is off until you turn it on. Choose there what it looks at; until you do, it looks at everything. What you pick when you start an analysis yourself does not change that. It starts no agent on what it finds. You get a message only when something new is found, or when it did not work. One that was due while Emberline was stopped starts once Emberline runs again.
- **New findings for each topic, at most** is the limit for the agent, 25 unless you change it. It is a limit and no goal: a short or an empty list is fine. Findings of an earlier analysis that still hold are listed as well and do not count towards it.

## Docker engine

Some projects only run in containers: their own compose file, a database, system packages. Emberline runs an isolated Docker engine next to the runner, so agents can build and run containers and Preview can show a compose service. It is on by default: `make up` and `docker compose up -d` start it. The first start pulls `docker:29.8.2-dind-rootless` (a few hundred MB).

**Turning it off.** Add this line to `.env` and run `make up` again (with the published images, `docker compose up -d`):

```sh
EMBERLINE_DOCKER_ENGINE=0
```

Core and the runner then run without the bundled engine, and no engine container is created (with an engine of your own set through `EMBERLINE_DOCKER_HOST`, Emberline keeps using that one). Do this on a host that refuses privileged containers or overlayfs: there the `docker` service keeps restarting, **Settings → Docker** shows "Docker engine: unreachable" with the reason, and everything else keeps working, but the wizard writes command previews instead of compose previews. Remove the line and run `make up` to turn it on again. **Settings → Docker** shows "Docker engine: on (version)", "off", "unreachable" with the reason, or "not configured" when core was started from a compose file older than 0.3.5.

**Stopping it.** `make down` stops the engine with the rest. To stop only the engine while the rest runs, use `docker compose stop docker` (remove its container with `docker compose rm -sf docker`); Emberline then shows it as unreachable until you start it again, so for good set `EMBERLINE_DOCKER_ENGINE=0` (with an engine of your own that stays in use, and only the bundled one stops).

**Upgrading from 0.3.4 or earlier.** With the published images, also download the current `deploy/compose.yaml`: the old file never starts the engine, and an update that only pulls new images (Portainer's "pull and redeploy", a NAS image update) keeps it, so Emberline then says that no Docker engine is configured. The `COMPOSE_PROFILES=docker` and `EMBERLINE_DOCKER_HOST` lines in `.env` are not needed any more; leaving them does no harm. `make up-docker` is gone: `make up` does the same.

**What agents get.** While the engine answers, every run gets `DOCKER_HOST` and the client certificate variables, plus `EMBERLINE_COMPOSE_PROJECT` (`emberline-` and the first 8 characters of the run id). Its first prompt asks the agent to use that compose project, not to publish fixed host ports, and to stop what it started. A run that takes over another run's worktree keeps that compose project. `worktree.yml` setup and teardown commands and Build & Verify get the same variables. Tests that start their own containers with Testcontainers work without further settings. All agents share this one engine.

**Preview ports.** Command previews use `EMBERLINE_PREVIEW_PORTS_RUNNER` (default 4300-4324), published by the runner; compose previews use `EMBERLINE_PREVIEW_PORTS_DOCKER` (default 4325-4349), published by the engine. Both are published on `EMBERLINE_BIND`, and the preview link uses the host name you opened Emberline by (`EMBERLINE_PREVIEW_HOST` overrides it). With the default bind `127.0.0.1` the links open only on the Docker host itself; from other devices, reach those ports the way you reach Emberline (a VPN, or a bind address on a private interface).

**A password for previews.** Previews have none at first: whoever reaches their ports can open them. Under **Settings → General → Password for previews** you set one for the previews of all projects. A visitor then types it once per browser and is let in for 30 days. Where you are signed in to Emberline you are not asked, as long as Emberline can tell your device's address from others; if it cannot, for example behind a proxy it does not know, the panel says to open the preview in a tab of its own, where the password is asked once. While a password is set, container previews use the runner's port range too, so both kinds share its 25 ports. Turning the password on or off stops the previews that run; changing it does not, but everyone has to type the new one.

**Cleanup.** When a worktree is pruned (by hand, by **Clean up finished**, by the automatic clean-up, or with its project), Emberline runs its teardown commands and then `docker compose down -v --rmi local --remove-orphans` for the worktree's compose project and for the preview project of every run in it (up to 2 minutes per `down`). That removes their containers, volumes and the images they built; images pulled under their own tag stay. Deleting a run does the same for its preview project, and for its own project when no other run works in that worktree. A Stop only stops the preview's containers. The first sweep runs a minute after Emberline starts and then every 30 minutes: it removes compose projects named `emberline-…` whose run is gone or ended without a worktree (up to 10 at a time). Once a day it also deletes dangling images and build cache older than 72 hours. It never touches a compose project with another name. Files that a container wrote into the worktree as a user other than root belong to a user the runner cannot delete. When the normal removal fails on them, Emberline hands them back through a throwaway `busybox` container (pulled the first time) and removes the worktree again.

**Docker page.** **Settings → Docker** lists Emberline's own compose projects in the engine (Agents, Previews, Build & Verify, and Leftovers that the cleanup removes), with their containers, state and published ports (a port of `EMBERLINE_PREVIEW_PORTS_DOCKER` is a link, like a preview link), the engine's disk use, and when the cleanup and the image prune last ran. **Logs** shows the end of a project's output, **Stop** takes its containers down and keeps its volumes, **Remove** also deletes its volumes and the images it built, and **Clean up now** runs the cleanup with the prune at once. Leftovers only offer **Remove**: a stopped leftover would keep its volumes, and the cleanup could no longer find it. Stopping a running agent's project is allowed, with a warning, since the agent may be using it. Compose projects with other names never appear there.

**Privileged, but rootless.** Docker inside a container needs the `privileged` flag, also in rootless mode. In plain words: the engine container can reach much more of the host's kernel than an ordinary container (devices, mounts, kernel settings). Emberline uses the rootless engine, so the Docker daemon and every container it starts run as an unprivileged user (uid 1000 and its sub-uids), never as root on the host. The host's Docker socket is never mounted, so agents cannot see or control the host's own containers. It is on by default; if you do not accept that trade, turn it off with `EMBERLINE_DOCKER_ENGINE=0`. [SECURITY.md](../SECURITY.md#the-docker-engine) has the details.

**Storage.** Images, containers and volumes live in the `docker-data` volume. `make down` keeps it; `docker compose down -v` deletes it, along with the engine's certificates (a new set is made at the next start). The engine stores layers with overlayfs, which works on ext4, xfs and btrfs; on ZFS (TrueNAS, for example) it needs OpenZFS 2.2 or later.

## Local models

Add your server under **Settings → Local models** with its address, for example `http://192.168.0.20:11434`. **Add and test** asks it from the runner, where the agents work, so `localhost` means the runner and not your computer: use the server's address on your network, also when it runs on the same machine as Emberline. The server must listen on that address (Ollama: `OLLAMA_HOST=0.0.0.0`).

- **Check** a model before you use it: it says which agents can work with it and warns when it doesn't call tools or has less than 32k context. Set the context on the server itself (Ollama: `OLLAMA_CONTEXT_LENGTH`).
- **OpenCode** is the recommended agent; install it under **Settings → Agents**. Anthropic does not support Claude Code with other models, so that one is an experiment.
- Each server has its own number of tasks at the same time. When it is off, its tasks wait and continue when it is back.
- **Use only local models** (in a project's settings) promises that no agent, review, suggestion or plan of that project uses a cloud model. It does not block the network: an agent can still run a command that goes online.
- Emberline never sends your logins or cloud keys to such a server.

## Assistant

The round button on every page opens a chat about the project you are in, or about all of them. Ask what is going on, press **What next?**, or say what you want done. It does it itself or proposes tasks for agents on a card; read what each agent is told, **Edit** what you like, and press **Start**. Nothing happens before that, unless you choose another mode.

- **The mode** stands under the message box, and under **Settings → Assistant**. It holds for all chats and devices. **Plan** shows the steps and waits for your yes. **Half auto** does them at once, also merging, pushing, settings and new projects, and asks only before it deletes something, keeps fewer backups or builds, cleans up Docker or changes the live site. **Full auto** asks nothing, also not before it deletes or deploys. In every mode the card shows what was done, a password or key is only ever entered by you, and a task waits for your review where the project says so and you did not ask for the merge.
- **Who answers** is under **Settings → Assistant**: any of your agents, or a model on your own server. A small model is enough. Under **If that fails** you can add up to three others, also another model of the same agent. Without a message it uses nothing, and **Tokens a day** is its limit. **Show the assistant** turns it off.
- **The button** can be dragged. It goes to the nearest edge and stays there on that device; with the keyboard, an arrow key sends it to that edge.
- **On all devices:** a chat is the same everywhere, and new messages appear at once.
- **Copy, search, go back:** under each message stand its time and a button that copies it; code has its own. The magnifier at the top searches the open chat: `Enter` goes to the next older place, `Shift+Enter` to a newer one. The arrow under one of your messages goes back to it: its text and files return to the message box, and the talk after it leaves the chat. Nothing that was started since then is undone, and its card stays; the window that asks you lists the tasks, with a link to Git for those whose merge you want to undo.
- **Who does the work** stands on the card. It is the agent of the persona, unless you name an agent or a model in your message.
- **A new project:** say that you need one and what it should do. The card shows its name and its first tasks, and **Create and start** makes the project and starts them. **Edit** changes the name. The talk that led to it moves into the chat of the new project, back to the last thing you started or to a pause of half a day, and the chat it comes from says so. A card for other work that still waits stays there.
- **What your yes covers** stands on the card. Tick **Merge into main when the checks pass** and **Push**, or untick the merge to look at the work first; they are set already as you asked, as in "add a menu, but show me before you commit". Where that differs from what the project does by itself, choose whether it holds only for this request, always in this project, or in all of them. Without the tick, finished work waits for your review.
- **What happens next:** Emberline follows the request. A task that waits for another, also for one the project has already, starts once that one is done. The chat tells you when a task needs you, when one fails, and when everything is done and pushed. If the check in the browser finds problems, press **Start** under them to have them fixed and checked again; in **Half auto** and **Full auto** that happens by itself, twice at most. **Stop here** on the card ends it: a running agent goes on, but nothing more starts, is merged or is pushed because of that request.
- **Running your app:** say "run the app" or "I want to open it on my phone". Emberline starts it from main, and the card shows an address for every device in your network, also for an API. The first start takes a few minutes. When it does not start, the card says why; **Let an agent fix it** starts a task for it. For an app that Emberline cannot start by itself, that agent writes `.emberline/start.sh`, which Emberline then runs with the port in `$PORT`. Who can reach the address depends on `EMBERLINE_BIND`, see **Preview ports** above.
- **In Docker:** say "run it in Docker" or "dockerize this project". One press covers all of it: an agent writes the Dockerfile and compose file when they are missing, its work is merged when the checks pass (or, in **Plan**, waits for you if you merge yourself), the project's preview switches to the container, as under **Project settings → Container preview**, and the app starts. The chat then shows its address. Without the Docker engine nothing is started, and the card says why. An app you asked to run without naming Docker can run either way; the card says when it runs in Docker.
- **What it does itself** after your press on **Do it**: start, change and delete tasks, answer or stop their agents, run checks again, merge finished work or undo a merge, push and pull, add, start, switch and delete schedules, make a backup, update the agents, clean up Docker, and delete a project (in the chat about all projects). It goes through the steps in their order; when one fails, the card says why and **Try again** goes on from there. In **Half auto** only the deletions and the cleanup of Docker wait for the press.
- **What it looks at:** for an answer it can read the project's files, its Git state, tasks, what their agents said and changed, the app with its address and output, deploys, usage and limits, installed versions, schedules, backups and Docker. So you can ask "give me a curl request for it" while the app runs. It does not see the address or sign-in of a server you deploy to. Files that usually hold passwords or keys are never shown to it.
- **Your files** are listed under **Settings → Uploads**, together with those of your tasks. Search and filter them there, pick several with **Select files** (on a phone, rest a finger on one) and download them as one ZIP file or delete them. Before anything goes, Emberline says which files an unfinished task or a proposal of the assistant still needs.
- **Deploying:** once a project has its server, ask for it, as in "merge it, then deploy it". When the work is merged, the assistant shows what would go where and waits for your yes, each time, except in **Full auto**. See [Deploy to your own server](#deploy-to-your-own-server).
- **Settings:** say what you want in your own words: "write in Turkish", "don't commit before I say so", "no messages at night", "let Codex review". The card shows the old and the new value and, where it matters, whether it holds in one project or in all; in **Plan** nothing changes before you press **Apply**. A change that needs a key from you, or an address that you did not write yourself, waits in **Half auto** too. Agents always save their work in their own copy of the project; with **Merge when checks pass** off, nothing reaches main before you merge it.
- **Things to add:** a Git account, a repository, an SSH key, an MCP server, an SDK, an API key, a place for notifications, a server or a test account. It fills in what it knows, and you check it; what you did not write yourself is marked. Emberline makes SSH keys itself and shows only the public half to copy.
- **Passwords, tokens and keys** have their own field on the card and go straight to Emberline, not to the assistant. If you type one into the chat, Emberline takes it out where it recognizes it.
- **What it can't do:** publish releases, change the password of Emberline, restore a backup, or give agents more access. It says so and tells you where to do it.
- **Projects with only local models** are left out of the chat about all projects when a cloud model answers, and their own chat uses a local model.

## Deploy to your own server

Emberline can put a project on a server of yours over SSH, such as a TrueNAS, a home server or a rented Linux machine.

**Add the server** once, under **Settings → Servers**:

1. Give it a name, the user to sign in as, its address and its SSH port. Take a user that may do only what the deploy needs. For Docker it must be able to run `docker` without a password; a user who can do that has, in effect, full control of that server.
2. Copy the line Emberline shows into `~/.ssh/authorized_keys` of that user. On TrueNAS it goes into the user's **Authorized Keys**, and the SSH service must be on. The key is made for this one server, and its private half never leaves Emberline.
3. Press **Check**. The first time, compare the fingerprint with the one the server prints, then press **Yes, trust it**. If the server ever shows another one, Emberline stops and asks again.

The server needs `sh`, GNU `tar`, `gzip`, `awk`, `find` and `sort`, and `curl` or `wget` if it should ask an address. **Check** names what is missing.

**Set the project's place** on **Git → Deploy**: a name such as Live, the server, a folder there (`/srv/shop` or `~/shop`), the command that starts a new version, and, if you like, an address that must answer afterwards. The server itself asks that address, so `http://localhost:3000` is right for an app that runs there. **Add another place** gives the project one more, such as Test, with a folder of its own. What you tried there goes on to the other with **Deploy the version from Test**.

**Deploy the newest version** sends the newest commit of the working branch and runs the command in that folder. The page shows how far it is and what the server printed. Good to know:

- Only committed files are sent. Files in Git LFS and submodules are not.
- What earlier deploys brought and the new commit no longer has is removed. Everything else in the folder stays, so keep `.env`, uploads and databases there, and not in the repository. The first deploy replaces files of the same name.
- **When it fails**, the files from before come back and their command runs again. The page says whether that worked, or that nothing had changed yet. Changes your command made elsewhere, such as in a database, are not undone.
- The command may take up to 30 minutes.
- **If the connection breaks** or Emberline restarts, the server finishes by itself and Emberline reads the result later.
- **Go back to it** beside an earlier deploy puts that version there again.
- Emberline keeps its own notes and the files from before in `.emberline-deploy` in that folder. Leave it there, and add it to `.dockerignore` if the command builds an image.

Agents don't see the server's address, user or key. They do write the files you deploy, and the command may run those on your server, so look at the changes before you say yes.

## Phone and notifications

Emberline works at phone width and can be installed as an app from the browser's menu (**Install app** or **Add to Home Screen**). Browsers offer this, and notifications while the page is closed, only over HTTPS: put Emberline behind a reverse proxy with a certificate (Caddy, Traefik, Tailscale Serve), and open it there.

- **Over HTTPS:** turn on **Settings → Notifications → Notify this browser** on each device. On an iPhone, add Emberline to the Home Screen first and do it in the installed app. Messages are encrypted for that browser and pass through its maker's push service (Google, Mozilla or Apple).
- **Over plain HTTP:** use [ntfy](https://ntfy.sh) on the same page. Enter Emberline's own address there too, so that tapping a message opens the run.
- **At night:** set **Quiet hours** on the same page. What still matters when they end comes in one message.

## Desktop, mobile, embedded, Java, .NET and Python projects

Agents are not limited to web apps. The runner ships the system libraries that need root (Xvfb, GTK and webkit2gtk, clang and ninja), and the large SDKs are one click away in **Settings → Project SDKs** (agents can also run `emberline-sdk install <id>`):

| Project type                            | What the runner provides                                                                                                                      | Build & verify gate                                  |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| Electron                                | Node, Xvfb (`xvfb-run`) to launch the app and its UI tests                                                                                    | `npm run build` / `lint` / `test`                    |
| Tauri                                   | Rust, webkit2gtk and the other Tauri system libraries                                                                                         | npm steps, then `cargo check` in `src-tauri`         |
| Flutter (web, Linux, Android)           | `emberline-sdk install flutter`, clang/ninja/GTK; APKs need the Android SDK                                                                   | `flutter analyze`, `flutter test`                    |
| Android, Capacitor, React Native / Expo | `emberline-sdk install android` (JDK 21 + Android SDK)                                                                                        | `./gradlew assembleDebug`                            |
| ESP32 / Arduino / STM32 (PlatformIO)    | `emberline-sdk install platformio`; `emberline-sdk install esp-qemu` to run ESP32 firmware without a board                                    | `pio run`, plus `pio test -e native` when present    |
| Java, Kotlin (Maven, Gradle)            | `emberline-sdk install java` (JDK 21 + Maven)                                                                                                 | `./mvnw verify` or `mvn verify`; `./gradlew build`   |
| .NET                                    | `emberline-sdk install dotnet`. Tests of projects for an older .NET run on .NET 10. WPF and Windows Forms compile, but only Windows runs them | `dotnet build`, then `dotnet test`                   |
| Python                                  | Python 3; the packages go into the project's own `.venv`                                                                                      | compiles every file, then `pytest` or Django's tests |

**Programs for Windows and macOS.** The runner is Linux, so not every stack becomes a program for another system. For Windows, C# on .NET (WPF, Windows Forms, or Avalonia for Linux too), Go without cgo, and Electron as a zip do; Python, Tauri and Flutter do not. The assistant and the agents know this and choose accordingly when you name no language, and **New project** has a preset for Windows desktop apps. The finished `.exe` is offered for download with the task and under **Code → Builds**; nothing here can start it, so try it on a Windows computer. Apps for iPhone and signed macOS apps need a Mac.

**Finished files.** Every tool builds to a folder of its own, so agents copy what a person installs, runs or flashes to one place, `.emberline/builds/`, whatever the project. Emberline keeps a copy of everything in it for download under **Code → Builds** when the run finishes, and never commits it. Builds that did not go there are found too: files such as `.exe`, `.apk` or `.deb` by their extension, and programs for Linux and macOS, which have none, by their content. Only a program that lies in the repository itself, a downloaded tool in a hidden folder, or a step of the build is left out. A program for Linux or macOS needs `chmod +x` once after the download.

**Newer versions.** Emberline looks for newer releases of Java with Maven, .NET, Flutter and PlatformIO in the lists of their publishers, together with its other updates. **Settings → Updates** and **Settings → Project SDKs** show them, and nothing is installed until you press **Update**. The download has to match the checksum its publisher states. It then waits up to ten minutes for programs that use the SDK, such as a build or a running app; when they do not end, nothing is changed and the terminal says what to stop. When the new version does not start, the old one comes back. The Android SDK and the ESP32 QEMU come with Emberline and change with it.

**Several versions of Java and .NET.** Java 21 and .NET 10 come first; **Add version** in their row under **Project SDKs** puts any other one beside them, out of the list of its publisher (Java from 8, .NET from 6). Those that get no more updates say so. Each takes 200 to 650 MB. `java`, `mvn`, `./gradlew` and `dotnet` then start the version a project needs. The first of these that is installed decides:

1. the version a file of the project names: `global.json`, `.java-version`, `.sdkmanrc` or `.tool-versions`
2. your choice in the project's settings, under **Checks**
3. what the project files build for: the target framework, or the Java version in `pom.xml`. Gradle changes to another Java only when it builds for a newer one; for its toolchains it knows every installed version
4. Java 21 or .NET 10

All versions of Java share one Maven, and the Android SDK always uses Java 21.

**Another SDK.** For a toolchain that is not in this table, choose **Add an SDK** on the same page. It takes the `https` address of a `.zip` or `.tar` archive for Linux, the SHA-256 checksum its publisher states, the folder in the archive that holds the programs, and variables if the SDK needs some (`{folder}` in a value is where it is unpacked). A file with another checksum is not installed. The programs are then on the `PATH` of every agent and check, before the system's own except for the few the agents run on (Node, Python, Git, the shell). For a newer version, remove the SDK and add it again. Agents can fill the form in with `emberline-sdk suggest`; nothing they suggest is installed until you add it. Tell Emberline how to build such a project with `checks` in [`.emberline/worktree.yml`](CONFIGURATION.md#project-setup-emberlineworktreeyml).

A missing toolchain fails the gate with the command that installs it, so an agent can fix it itself. Projects of other kinds, such as Terraform or Helm, need their own commands under `checks` in [`.emberline/worktree.yml`](CONFIGURATION.md#project-setup-emberlineworktreeyml). There is no display or Android emulator in the runner: GUI apps run under Xvfb and APKs are built, not run.

**Nothing was checked.** When a task changed code and the project has nothing to check it with, it does not merge by itself. Its page says **Nothing was checked**: read the changes and merge it, or let the agent add checks. Changes to texts, styles, data and pictures merge as before. Turn this off for all projects under **Settings → Checks**, or for one in its settings.

**Flashing a real board.** To let agents flash and monitor a USB serial board, enable [`compose.usb.yaml`](../compose.usb.yaml) in `.env` (it is commented out in `.env.example`): set `EMBERLINE_SERIAL_DEVICE` to the board's `/dev/ttyUSB*` or `/dev/ttyACM*` device and `EMBERLINE_SERIAL_GID` to the group that owns it on the host (`stat -c %g /dev/ttyACM0`), then run `make up` with the board plugged in. With the published images, uncomment the `devices` and `group_add` lines in `deploy/compose.yaml` instead. The device keeps its name inside the runner. This works on Linux hosts; Docker Desktop on macOS and Windows cannot pass USB devices through.
