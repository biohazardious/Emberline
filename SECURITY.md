# Security policy

## Reporting a vulnerability

Please **do not open a public issue** for security problems. Report them privately through GitHub: on the repository's **Security** tab, choose **Report a vulnerability**. Include the version or commit, your setup (bind address, reverse proxy) and the steps to reproduce.

You will get an answer within a week. Fixes land on `main` and in the next release; the advisory is published once a fix is available.

## Supported versions

Only the latest release and `main` receive security fixes.

## Supply chain and release images

### The release gate

CI publishes `ghcr.io/biohazardious/emberline-core` and `ghcr.io/biohazardious/emberline-runner` (linux/amd64) only after the `supply-chain` and `secrets` jobs pass, as well as lint, tests and the end-to-end suite. A version tag cannot publish images while either of these holds:

- **A high or critical advisory** in a production dependency (`pnpm audit --prod`), or **a critical advisory** in a dev dependency (`pnpm audit --dev`: the build and test tooling, which runs in CI and on developers' machines but never ships), that `scripts/supply-chain/audit-allowlist.json` does not accept. An entry names the GHSA id and the affected package, says why the advisory does not affect Emberline, and has an `expires` date. After that day the gate fails again until the dependency is fixed or the entry is reviewed again. An entry that no longer matches anything shows up as a warning: remove it. If the registry cannot be reached or returns an incomplete report, the gate fails.
- **A new install script.** pnpm runs install scripts only for `pnpm.onlyBuiltDependencies`, and that list stays `better-sqlite3`, `esbuild` and `node-pty`. `cpu-features` and `ssh2` have install scripts that were reviewed and stay off (`pnpm.ignoredBuiltDependencies`): they only build optional native bindings, and ssh2 works without them. With `strictDepBuilds` in `pnpm-workspace.yaml`, the install fails for any other dependency with an install script. The gate fails if either list grows, if `pnpm ignored-builds` reports an unreviewed package, or if `pnpm-workspace.yaml` or `.npmrc` sets something that gets around the list (in any spelling pnpm reads, including the `.npmrc` list form `only-built-dependencies[]=...`).

**Before a release**, bring the pinned tools up to date: the Docker CLI with its plugins, the browser tools and fallback Chromium in the runner image, gitleaks, and the SDKs of `emberline-sdk`. `make tools` lists the ones with a newer stable version, and `make tools-update` writes the new versions. It downloads each file to take its sha256, and compares it with the publisher's own where there is one, so a tampered download still fails the build or the install. Then run `make ci` and `make e2e` before the tag. Not on that list: Docker's engine and Node.js follow moving tags, and pnpm is raised by hand (`package.json` and the `Dockerfile`).

The secret scan runs gitleaks over the whole history with `.gitleaks.toml`.

Run the gate locally after an install with `pnpm supply-chain` (Node 24 or later), or with `make supply-chain`. Changing the allowed or reviewed packages means changing `scripts/supply-chain/builds.ts` too, so the change shows up in review.

### Verifying an image

Each pushed image digest is signed with [cosign](https://docs.sigstore.dev/) keyless signing: the certificate comes from the CI run's GitHub OIDC identity and is logged in Sigstore's public Rekor transparency log. No signing key exists to leak. Each GitHub release attaches the images' SPDX SBOMs (`emberline-core.spdx.json`, `emberline-runner.spdx.json`), and each image has a signed attestation of its SBOM's SHA-256. The attestation carries the digest, not the SBOM: the runner's SBOM is too large for Sigstore's public log.

You need cosign 2.x or later. A tag can move, so verify it once and then use the digest the output names. To check that an image was built by this repository's CI workflow from a version tag:

```sh
IMAGE=ghcr.io/biohazardious/emberline-core:0.28.1
cosign verify "$IMAGE" \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com \
  --certificate-identity-regexp '^https://github\.com/biohazardious/[Ee]mberline/\.github/workflows/ci\.yml@refs/tags/v'
```

For `edge` images built from `main`, use `@refs/heads/main$` in place of `@refs/tags/v`. To check one exact release, use `--certificate-identity https://github.com/biohazardious/Emberline/.github/workflows/ci.yml@refs/tags/v0.28.1` instead of the regular expression. The output names the digest that was verified. Pull that digest (`docker pull ghcr.io/biohazardious/emberline-core@sha256:…`) or pin it in your compose file.

To check an SBOM from the release against the image's attestation, download `emberline-core.spdx.json` from the release, then compare the two digests. They must be the same:

```sh
cosign verify-attestation "$IMAGE" --type https://github.com/biohazardious/Emberline/sbom-digest/v1 \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com \
  --certificate-identity-regexp '^https://github\.com/biohazardious/[Ee]mberline/\.github/workflows/ci\.yml@refs/tags/v' \
  | jq -r '.payload' | base64 -d | jq -r '.predicate.sbom.sha256'
sha256sum emberline-core.spdx.json
```

A failed verification (no matching signature, another identity or issuer) means the image did not come from this repository's CI. Do not run it, and report it as described above.

## Security model

Emberline gives AI agents a shell, your git credentials and your provider logins. An Emberline login is roughly equivalent to SSH access to the runner container, so protect it accordingly.

### What Emberline protects

- **Who can log in.** A single admin account, hashed with argon2id. An authenticator app can add a second step (**Settings → General → Second step at sign-in**): each code is taken once, wrong ones count toward the block for failed tries (five close the sign-in for 15 minutes for the address they come from; a browser you signed in with before has tries of its own, so others cannot lock it out), and turning it on signs out all other browsers. The password of a fresh instance comes from `EMBERLINE_INITIAL_PASSWORD` or from its first visitor; see [The first start](#the-first-start). Sessions are HTTP-only cookies (`Secure` and `__Host-` over HTTPS). Each sign-in also gets a per-login key that the browser keeps in local storage: changes (non-GET API calls) send it as the CSRF header with a matching `Origin`, and WebSockets send it as a subprotocol, so the cookie alone only allows reads. A new sign-in ends that browser's older session; revoking sessions also closes their WebSockets.
- **Core from workspace code.** Core holds the database and the provider secrets and never executes anything in a workspace. Agents, installs, builds and tests run in the separate runner container, and Emberline's own git and Docker commands in the `ops` container. Git commands disable repository hooks and command-running config.
- **Secrets from the browser.** Provider API keys, forge tokens, notification tokens and addresses, and the values of MCP servers' environment variables are write-only in the UI and API: they are never sent back to the browser. Of an SSH key, the browser gets only the public key and its fingerprint.
- **Forge tokens stay in core.** Each forge account's token is sent only to that account's server, by REST calls and by core's git gateway. For Emberline's own git, git in the `ops` container (no credentials) uses a one-time URL that core accepts only from that container. It lives for a few minutes (up to 60 minutes for an import clone), for one repository and one service, and for a push only for the one planned change: a branch moved forward from the commit core read to the planned commit, a new tag, or a branch delete a person asked for. Core adds the token and streams the data through without parsing git objects: of a push it reads only the command list, to check the ref and its old and new values. The runner, ops, ptyd and agents never receive the token. Agents cannot see the one-time URLs either (see [The shared runner](#the-shared-runner)); one that caught one while it lives could use it once, within those limits. An ssh address goes through the same gateway with an SSH key (next item). An https address without an account works for Emberline's own git (import, Refresh, Push main) only if it needs no credentials, such as a public repository: that git runs in the `ops` container, which has none and does not see the runner's home.
- **SSH keys stay in core.** Emberline's SSH keys (one shared by every project, and a project's own key if it has one) are made in core and kept in its database, the private key encrypted like forge tokens. For an ssh address, git in the `ops` container still talks only to a one-time URL of core's git gateway; core opens the ssh connection itself, logs in with the project's chosen key and runs the server's `git-upload-pack` or `git-receive-pack`, with the same push checks as for https. No private key is ever written to a file, a log, a command's arguments or environment, or any volume the runner or ops mounts. A one-time URL is bound to the key it was made for, so after **New key** or **Delete** an operation already running fails instead of using another key. A project's own key, added to that repository's deploy keys, reaches only that repository; the shared key reaches whatever the account or server you added it to allows.
- **Host keys are checked.** Core accepts a server's ssh host key only when it is one of GitHub's, GitLab's or Bitbucket's published keys (the list comes with Emberline) or one you trusted in the UI after seeing its fingerprint. For a host with known keys, core offers only their key types, and any other key counts as changed: the operation is refused, with no way to trust it there, until you remove the old trusted key in Settings → SSH key → Trusted host keys. Host names are compared in one normal form (case and a trailing dot do not matter), and nothing is ever trusted without you seeing its fingerprint.
- **Default branches.** Emberline pushes a project's default branch only when a person clicks Push main or approves a promote or release on the Git page, or after a merge when the project turns on Keep pushed with the default branch as its target, and never with `--force`. With a working branch other than the default branch, the factory merges into the working branch and Keep pushed pushes that branch; main changes only by **Promote & release**, after the person approved it, and by auto-pull fast-forwarding local main to origin's main (commits someone already published there, such as a pull request merged on the forge; Emberline never merges into main by itself). With an integration branch as the target (the default for new opt-ins), Keep pushed pushes main there, fast-forward only, and the default branch changes only when you merge it on the forge. Run pushes refuse `main`, `master` and the default branch. No push is ever forced, with or without an account: every branch push is a fast-forward from the commit Emberline read; Emberline pushes a tag (a release's annotated version tag) only when origin has no tag of that name, and never moves or deletes one; and it deletes a branch on origin only when a person ticks **Also delete on origin** on the Git page's Branches tab, as a compare-and-delete that removes the branch only while it still holds the commit Emberline read. Auto-pull only reads origin: it moves local branches forward or merges origin into them, never rebases, and never pushes. **Match origin** resets a local branch to origin's only on the person's confirmation and keeps the old tip under `refs/emberline/backup/`, which nothing deletes automatically. Enable branch protection on `main` at your forge: it is the control that also stops an agent that uses a one-time URL it caught, or the credentials you gave the runner.

- **Your logins from your model servers.** A run on one of your own model servers gets that server's key (or a placeholder) and nothing else: no subscription login, no cloud provider key. Each CLI is pointed at the server through settings of that one run, in a configuration folder of its own, so neither your CLI configuration nor a subscription run changes. Tests check this against a server that records every request header (`apps/core/src/local-models.test.ts`, `e2e/ui/run.mjs`).
- **Which addresses a model server may have.** Only you, signed in, can add one; agents cannot. The address must be `http` or `https`. Addresses on your network are allowed, since that is where such servers are. Emberline's own services, cloud metadata addresses and link-local networks are refused, both when you save the address and on the address its name resolves to when the runner connects for a test, and a test never follows a redirect. The CLI makes its own connections during a run, so only point it at a server you trust. Keys are encrypted like the other secrets, never sent to the browser and masked in logs.

### What it does not protect

- **Values for the containers from agents.** The values entered for a project's compose file reach every container of its previews, and an agent writes the compose file of its own task. Use values made for testing. Emberline encrypts them in its database, never sends them back to the browser, and hides those of 8 characters or more in a failed preview's output.
- **Test account passwords from agents.** A project's test accounts exist so that an agent can sign in to your app, so the agent of a check gets the password, and with a cloud model so does its provider. Save only logins made for testing. Emberline encrypts the passwords in its database, never sends them back to the browser and hides them in the activity it shows, but the agent's terminal holds them while it is open, and the CLI's own session log in that agent's sign-in folder holds them for as long as that file exists, and activity from that log can show a password again once you changed it or deleted its account.
- **Agents from each other, when one means harm.** Each session is kept inside its own project, which stops mistakes and an agent that wanders off. But all of them run as the same user, agents of one kind share their sign-in folder, and the projects that may use Docker share one engine, so an agent that sets out to reach another project, or a login, still has ways to try. See [Kept inside the project](#kept-inside-the-project) and [The shared runner](#the-shared-runner). Don't run agents on untrusted code next to projects you care about.
- **Secrets at rest, from someone with the key.** Secrets in the database, SSH private keys included, are encrypted with AES-256-GCM under `EMBERLINE_SECRETS_KEY` or the key file. The compose files and the TrueNAS app keep that file in a volume of its own (`keys`), so a copy of the `data` volume alone does not open them. With an older compose file, and with the Helm chart unless you set the variable, it is `/data/secrets.key`, beside the database. Anyone with access to both volumes or to the Docker host can still read them, and snapshots from before 0.5.0 hold them in plaintext.
- **Traffic on the network.** Emberline does not terminate TLS. It listens on `127.0.0.1` by default. If you set `EMBERLINE_BIND=0.0.0.0` without a TLS reverse proxy or VPN, passwords and session cookies travel in plaintext on your network. That is also so on TrueNAS, where the app answers over plain HTTP.
- **Attached hardware.** With `compose.usb.yaml` enabled, every agent can read and flash the attached serial device.
- **The host from the Docker engine.** The engine is on by default and is a privileged container; see [The Docker engine](#the-docker-engine). `EMBERLINE_DOCKER_ENGINE=0` turns it off.
- **You from a proposal nobody read.** The assistant may use no tools (each agent starts without them or, like Antigravity, is refused each one) and in **Plan**, the mode it starts in, all it proposes waits for your yes. But it reads the titles and messages agents wrote, and files of the project when it looks at them. In **Half auto** a misleading one could start a task, merge, push or change a setting without you; deletions and deploys still wait. In **Full auto** nothing waits, so such a text could also have something deleted or deployed: use it only for projects whose files and issues you trust, and keep backups elsewhere. Keys stay hidden from it in every mode, and so do the address and sign-in of a server you deploy to. The address of an app that runs from Emberline's preview is told to it, and so to the provider of its model. Read a card that adds an MCP server or an SDK before you press **Apply**: its programs run with the agents' access.
- **Your server from what you deploy to it.** Agents never get a server's address, user or key, and nothing is deployed without your yes. But the files they wrote go there, and the command you set runs them with the rights of the user Emberline signs in as; one that may use Docker can do anything on that server. Review the changes first, and give Emberline a user of its own.
- **A project set to use only local models, from its agents' commands.** The switch makes sure that no agent, review, suggested answer or plan in that project uses a cloud model; when no local model is ready the work waits or fails, and never falls back to the cloud. It is not a network block: a command an agent runs can still reach the internet.
- **What agents do with their access.** Agents can run arbitrary commands in the runner, reach the network and push branches with the credentials you gave them. Review their changes before merging.

### Kept inside the project

Every agent, project terminal, setup, build, check and preview command runs in a sandbox of the Linux kernel (Landlock) that ptyd puts on it before it starts, and that it and everything it starts can't take off. It is the same for every agent. In the workspaces folder such a session can:

- change its own project's folder, `.git` included, and that project's worktrees;
- read, but not change, the folders of the projects in its group that its agents are told about. A project that allows only local models is not among them for a project that also uses the cloud. The group's settings count at the moment the session starts: a change reaches the sessions started after it;
- change its project's home (`/workspaces/.homes/<project id>`): settings, caches, what npm and pipx install globally, and pnpm's store. A project whose `node_modules` came from the store of all projects (`/workspaces/.pnpm-store`, before 0.29.0) goes on with that one until you delete its `node_modules`;
- read and run, but not change, the installed CLIs and SDKs. `emberline-sdk install` asks Emberline, which installs only SDKs it knows, at versions it checks;
- open nothing else: not another project's files, worktrees or git data, and not the list of projects.

**Sign-ins.** Claude Code, Codex, Copilot and Antigravity each keep their login, settings and saved conversations in a folder of their own (`/opt/ai-tools/signins/<agent>`, in the `runner-tools` volume). A run, review, suggestion or answer opens only the folder of the agent that does it. Setup, build, check and preview commands open none, and neither do OpenCode, Aider and runs on your own model servers, which need no login. The terminals you open yourself open all of them, so that you can sign in and use any agent there. The first start after the update from 0.18.0 or older moves the logins there. If that fails for an agent, for example on a full disk, its login stays in the runner's home, where every agent can read it, and the runner's log says so; the next start tries again.

A session also can't read the environment or memory of processes outside its sandbox, such as another agent's provider key.

What it does not stop:

- **The Docker engine, where you allow it.** All projects share it, and the workspaces folder is mounted in it, so a container can mount another project's folder. A project's agents, builds and checks get to it only with **Project settings → Agents → Agents may use Docker**: off for a new project, on for those from before 0.29.0. Without it, the engine's client certificate is closed to them. Previews of a compose file do not need it, and a container of such a file can mount what the file says. `EMBERLINE_DOCKER_ENGINE=0` turns the engine off for all projects.
- **Settings in a sign-in folder.** All sessions of one agent share its folder, because its login is renewed there. An agent can leave a setting or hook in it that the same agent then reads in another project. Separate logins for each project would stop that, and Emberline has none.
- **Flutter and the Android SDK.** Both change their own folder while they build, so a project that uses them may write there, and the next project that builds with them runs what it finds.
- **Settings you make in the runner's home.** Those of git, npm, pip, Cargo, Maven, Gradle, NuGet and Docker, and the shell's, are copied to every project's home, a token in them included. Any other login there, such as the GitHub CLI's, is closed to projects.
- **Small things.** The mode and dates of another project's files can be changed and their size read, by an agent that knows their path. Agents can also read each other's command lines and stop each other's processes.
- **Terminals outside a project.** A terminal opened for all workspaces, the sign-in terminals and tool installs are not confined. An agent you start by hand in such a terminal is not either, and in any terminal it can open every agent's sign-in.

It needs Landlock in the Docker host's kernel (Linux 6.2 or newer, with Landlock turned on, as most distributions and TrueNAS SCALE have it). Without it, nothing starts in the runner until you allow it with the button in the message at the top of the page; sessions then run unconfined, and the message stays. It says "Update the runner image" while the runner is too old to do it. A runner image older than 0.19.0 keeps no sign-ins apart. `/api/health/deep` shows it too (`runnerConfines`).

### The shared runner

The coding agents and terminals run in the runner container as one Unix user (`node`, uid 1000), with that user's groups (`dialout` too, for a USB board). The workspaces, every project's `.git`, the runner's home (`/home/node`) and the AI tools folder (`/opt/ai-tools`) belong to that user; what a session of a project can change of them is told in [Kept inside the project](#kept-inside-the-project). Since 0.7.0 nothing of Emberline's own runs as that user where agents can reach it:

- **ptyd** (the runner's service, which starts every agent and terminal) runs as its own user, `ptyd` (uid 1001), with five capabilities and no others: setuid and setgid to start sessions as `node`, setpcap to give them none of its capabilities, kill to stop them, chown to give a session its terminal. Its socket is in a directory only `ptyd` and the group `emberline-core` (gid 1500) may enter. Core's user is in that group in the core image; agents are not, and cannot join it. So an agent cannot list, watch, type into or stop any session, or read an import clone's one-time address from a session's command line.
- **Emberline's own commands** (git for imports, merges, pushes and Refresh, the merge's file steps, the Docker CLI for previews and clean-up) run in the `ops` container: the runner image again, with a ptyd of its own that runs them as `node`, so files they write in the workspaces are owned as the agents' are. Agents have no process in it and cannot reach its socket (the `ops-socket` volume, mounted only in core and ops), and the runner's home, AI tools and logs are not mounted there. So agents cannot read those commands' command lines or environments (the one-time addresses of core's git gateway) or trace them, whatever the host's ptrace setting.
- **The browser daemon** behind the Live Browser runs as its own user, `browser` (uid 1002), with no capabilities, from a script in the runner image (`/opt/emberline/browser`, root's). Agents keep using it (Playwright, its socket), but cannot replace its script or the Playwright hook, or stop it. Claude's usage and limits panel is read by core.

Core starts nothing anywhere while the `ops` service is missing or does not answer: every page then says "Update the compose file: the `ops` service is missing", and the API answers `ops_missing`. `/api/health/deep` reports both sides: `checks.runnerSecured` (the runner's ptyd runs as its own user and starts sessions as `node`), `checks.ops`, and `ops` (connected, protocol, secured).

A coding agent that wants to do harm can still:

- **Change all of its own project, and others in a roundabout way.** It can change its project's files, git config and history, not only its own worktree, and other projects' by the ways named in [Kept inside the project](#kept-inside-the-project). That includes moving `main` in a project's repository directly: **Push main to origin** and **Keep pushed** then push what it put there, without the checks, the merge or a review, and a release on the Git page carries it along with what you approved. Branch protection at your forge is the control for what reaches it.
- **Read other agents' processes.** Agents share one user, so an agent can read the command lines of the other agents and terminals. Their environments (their provider API keys) and memory are closed to a session kept inside its project; without that, an agent can read them, and with the host's ptrace setting at `0` trace them; see below.
- **Open other sessions' terminal devices.** Every session's terminal (`/dev/pts/N`) belongs to `node`, so an agent can open another session's by name: read what is typed into it, racing that session's own program for the keystrokes (the provider Login terminal and your shells included), and write to its screen. It cannot reach the other end that ptyd holds, so it cannot read that session's output.
- **Fake the shared browser.** It can start a browser of its own on `127.0.0.1:9222` before the daemon does, or drive the daemon's `/action` and `/state` as core does, so screenshots and the Live Browser can show what it wants.
- **Change ssh keys, from a terminal outside a project.** What runs there can read and replace the runner's `~/.ssh` keys and `known_hosts`, which only the git in those terminals uses; a project's session cannot open them. Emberline's own git does not: it runs in the `ops` container, without the runner's home, and reaches ssh servers through core with Emberline's keys and host key list.
- **Race the repository config check.** Core checks a repository's git config before Emberline's own git runs there. An agent can still change that config between the check and git's own read of it. A program it names then does not start: with Landlock (see [Kept inside the project](#kept-inside-the-project)), Emberline's git in the `ops` container may run nothing but git itself. Nor can such a change send a one-time address elsewhere: Emberline tells git with each command what that very address means, which wins over the repository's config. On a host without Landlock, where you allowed agents all the same, the program would run, as `node` and without credentials, keys or the runner's home.
- **Disturb a merge.** Links or a named pipe it plants in its worktree's git directory can hold a merge for up to a minute, and with a well-timed race can make the merge's file steps in `ops` read another file that ops can read.
- **Control the Docker engine, in a project that may use it.** See [The Docker engine](#the-docker-engine).

The checks Emberline runs on an agent's work (the build gate, the secret and quality guards, the critic, reviews) are quality controls. They are not a security boundary against a hostile agent, which can change what they see or go around them.

What does hold:

- **No forge token or private SSH key reaches the runner or ops.** Core's git gets only one-time addresses of core's git gateway, short-lived and scoped to one repository and one operation, and uses them in the `ops` container (see [What Emberline protects](#what-emberline-protects)).
- **Emberline's own commands are the image's.** Core runs git, ssh, the merge's file steps, curl and the Docker CLI from the runner image's root-owned folders, by their full paths, with none of the runner's environment settings and none of the runner user's git or Docker configuration. A repository's git config cannot make them run a program, route traffic through a proxy or to another address, add a header or weaken TLS.
- **No agent can reach or replace ptyd.** The runner starts as root only to make its services' directories afresh (ptyd's socket directory, the browser daemon's, and the one the agents' Playwright hook reports to) and to delete the terminal logs an older Emberline kept, following no link, and then runs ptyd as `ptyd`. As root it changes nothing in the workspaces, the runner's home or the AI tools folder; the agents' logins are moved as `node`. ptyd starts nothing if its switch to `node` does not work, and core then starts nothing in the runner: every page says "Runner not secured". A runner started as another user (`user:` in a compose file) stops at once, and its log says to remove `user:`. Because the container starts as root, `docker compose exec runner …` opens a root shell; use `docker compose exec -u node runner …` for the agents' user.
- **Terminal output is not written to disk.** ptyd keeps a terminal's output in memory only, for as long as the terminal exists. Up to 0.16.0 it also wrote it to the `runner-logs` volume; the runner deletes those files when it starts. The CLIs' own session logs are separate: each agent keeps its own in its sign-in folder, because continuing a session needs them, and the other agents can't open them.
- **Core refuses an older runner or ops.** A runner image older than core gets no agent, terminal or command from core until it is updated; every page then says "Security update required: update the runner image". An `ops` service on an older image counts as missing.

`make e2e` checks these guarantees from an agent terminal and from the other containers; each one has a named test (SR-01 to SR-24, listed in [docs/TESTING.md](docs/TESTING.md#isolation-suite-securitymd-the-shared-runner)).

Still shared: one user, each agent's sign-in folder, and the Docker engine for the projects that may use it.

### The host's ptrace setting

Linux's Yama setting `kernel.yama.ptrace_scope` decides which processes may trace (debug) another process of the same user. With `1`, the default on Ubuntu and many other distributions, a process may trace only its own children. With `0`, or on a kernel without Yama, any agent that is not [kept inside its project](#kept-inside-the-project) may attach to another agent or terminal and make it do anything. ptyd and Emberline's own commands are out of reach either way: ptyd runs as another user, and the commands in another container. Docker's default seccomp profile allows tracing, and tracing a process of the same user needs no capability, so the container does not stop it.

It is a setting of the Docker host's kernel, shared by every container. To check it, run on the Docker host:

```sh
cat /proc/sys/kernel/yama/ptrace_scope
```

To set it to `1` now and at every boot:

```sh
sudo sysctl -w kernel.yama.ptrace_scope=1
echo 'kernel.yama.ptrace_scope = 1' | sudo tee /etc/sysctl.d/10-ptrace.conf
```

On TrueNAS SCALE, add it under System → Advanced Settings → Sysctl (variable `kernel.yama.ptrace_scope`, value `1`). `2` and `3` are stricter and also fine for Emberline, but they stop debuggers such as gdb and strace from attaching to a running process for everyone on the host, agents included.

The runner reports the value, and `/api/health/deep` shows it (`runnerPtrace`) as information.

### The Docker engine

By default Emberline runs a Docker engine of its own (the `docker` service; `EMBERLINE_DOCKER_ENGINE=0` in `.env` turns it off and no container is created) so agents can build and run containers and Preview can show a compose service. What that means for your host:

- **It is privileged.** Docker inside a container needs the `privileged` flag, rootless mode included. A privileged container can reach much more of the host's kernel than an ordinary one (devices, mounts, kernel settings), so a flaw in the engine or the kernel is a way out of it. The engine is on by default; turn it off if you do not accept that.
- **It is rootless.** The Docker daemon and every container it starts run as an unprivileged user (uid 1000 and its sub-uids), never as root on the host. A container's root is uid 1000 on the host; any other user in a container is a sub-uid from 100000 up.
- **It never gets the host's Docker socket.** Nothing in Emberline mounts `/var/run/docker.sock`. Agents cannot see, start or stop the host's own containers, and the engine has its own image store (the `docker-data` volume).
- **Its API needs a client certificate.** The engine listens on port 2376 of the compose network only (no published port) with mutual TLS. The entrypoint creates a CA and keeps it and the server key in the `docker-certs` volume, which no other container mounts. The client certificate goes to the `docker-client-certs` volume, mounted read-only into the runner and ops only. Core never talks to the engine itself: it runs the Docker CLI in the `ops` container, like its other commands. Something on the compose network that cannot start containers in the engine gets no access without that certificate. But anything that can start containers in the engine can take it: a container may bind-mount the engine's own `/certs`. We checked this: `docker run --rm -v /certs/client:/c busybox ls /c` lists `ca.pem`, `cert.pem` and `key.pem`; `-v /certs:/c` also shows the CA's private key (`/c/ca/key.pem`, readable as the container's root); and a `docker:29.8.2-cli` container given `/certs/client` controls the engine over TCP. So every agent that may use the engine, and every container an agent or a project starts in it, can control the whole engine.
- **The projects you allow share the engine.** Their agents can use the client certificate, so they can see and control every container, image and volume in the engine. Emberline gives each run its own compose project name, and a release's checks and a pull's heal their own (`emberline-release-<id>`, `emberline-pull-<id>`), and cleans up by those names, but a compose project is a naming convention, not a security boundary. The same rule as for the runner applies: don't run agents for projects you don't trust next to ones you do.
- **Published ports.** Compose previews are published on `EMBERLINE_BIND` from the `EMBERLINE_PREVIEW_PORTS_DOCKER` range (default 4325-4349, on `127.0.0.1`). Whatever a project serves there is reachable by anyone who can reach those ports.

### Preview ports on every install

By default 4300-4349 are published on `EMBERLINE_BIND`. The runner publishes the command-preview range `EMBERLINE_PREVIEW_PORTS_RUNNER` (default 4300-4324) on every install, and the Docker engine publishes the compose-preview range `EMBERLINE_PREVIEW_PORTS_DOCKER` (default 4325-4349) unless `EMBERLINE_DOCKER_ENGINE=0` turns it off. With the default `127.0.0.1` only the Docker host reaches them. With `EMBERLINE_BIND=0.0.0.0`, every dev server or compose service a preview starts is reachable from your network without logging in to Emberline, so use a private interface, a firewall or a VPN, and don't preview anything you would not show to the network.

**A password for previews** (off by default, under Settings → General) puts a sign-in in front of them. The runner's `ptyd` then holds every port of the runner range and passes a request on only with a cookie from its password page or from an address where someone used Emberline signed in within the last hour or so. The apps listen 10000 ports higher, which nothing publishes, and compose previews move to the runner range. The app never gets the cookies of Emberline. The password is stored only as a scrypt hash with its salt, and wrong ones are checked one at a time with a pause between them. What it does not cover:

- Everyone behind an address that is let in is let in, for example other people on that computer. Emberline does not let in loopback, its own addresses, the network's gateway or forwarded requests, and on Kubernetes it lets in no address at all.
- It is no protection from the agents. They share the runner's container with the previews and reach every app there directly. What an agent publishes itself from the Docker engine, on 4325-4349, has no password.
- A port that another program in the runner held first has none either. Settings names those ports, and no preview is started on them.
- Over plain HTTP the password and the cookie cross the network unencrypted. Choose another one than for Emberline.

### Preview ports and the session cookie

Browsers scope cookies by host name, not by port. On a plain-HTTP install, your browser therefore sends Emberline's session cookie (`emberline_session`, with a suffix when `EMBERLINE_INSTANCE_NAME` is set) to every preview on the same host name, for example `http://127.0.0.1:4325/` next to `http://127.0.0.1:7420/`. A preview runs code an agent wrote, so it can read the cookie and try to use it against Emberline. Over HTTPS the cookie is `Secure` and is never sent to a plain-HTTP preview.

Since 0.3.3 Emberline does two things against a replayed cookie:

- **A session is bound to the address that signed in.** A request with the cookie from any other client address gets HTTP 401 ("signed out: your network address changed"). Behind a reverse proxy with `EMBERLINE_TRUST_PROXY`, the forwarded address counts. `EMBERLINE_SESSION_BIND_IP=false` turns this off.
- **Cookies from Emberline's own containers are refused.** A request with a session cookie that comes from the `runner`, `ops` or `docker` container gets HTTP 403 (`session_from_container`), whatever proxy header it sends. Agents' own credentials (hook tokens, the demo capability URLs) are not affected. Core finds its containers by name (`EMBERLINE_CONTAINER_HOSTS`; for the git gateway, `EMBERLINE_RUNNER_HOSTS`) and accepts only answers that are loopback, or private addresses (10/8, 172.16/12, 192.168/16, fc00::/7) on one of core's own networks. `EMBERLINE_CONTAINER_NETWORKS` adds ranges such as a 100.64/10 Docker address pool; an answer must still be on one of core's own networks. With macvlan or ipvlan networks, core's own network is your LAN: if a named container does not exist (the `docker` service while `EMBERLINE_DOCKER_ENGINE=0`, or `ops` with a compose file from before 0.7.0), a LAN host with that name is taken for it. Its session cookies are then refused, and under a name in `EMBERLINE_RUNNER_HOSTS` it could use the gateway's one-time URLs.

**What remains.** When the browser runs on the Docker host itself and Emberline is bound to `0.0.0.0`, the browser and a container that connects to the host's published port can arrive from the same address (Docker's port forwarding). A replay is then not told apart from you.

**Full isolation (opt-in).** Set `EMBERLINE_PREVIEW_HOST` (in `.env`) to a host name other than the one you open Emberline by. For example, open Emberline as `http://emberline.lan:7420` and set `EMBERLINE_PREVIEW_HOST=http://previews.lan`, with both names pointing at the same machine. Previews then live on another host name and never receive Emberline's cookie.

Previews may be framed only from the configured preview ports on the preview host; when Emberline is opened on an IPv6 address, the policy allows any http(s) origin (the preview iframe stays sandboxed).

### The first start

Give a new install its password with `EMBERLINE_INITIAL_PASSWORD`: then there is no moment at which someone else can choose it. Core takes it once and stores only its hash; change it in Emberline afterwards, and remove it from your `.env`, which still holds it in plain text.

Without it, whoever opens Emberline first from a private network chooses the password, within an hour of the start; after that core has to be restarted. Once one is set, that page cannot set another. A visitor from the internet is refused, also behind a reverse proxy that sends `X-Forwarded-For`. On a rented server, open an SSH tunnel (`ssh -L 7420:127.0.0.1:7420 you@server`) or use a VPN; `EMBERLINE_SETUP_FROM_ANYWHERE=true` turns the check off.

The check can only judge the address it sees. A proxy that does not send `X-Forwarded-For`, and some Docker setups that replace a visitor's address with Docker's own, make a stranger look local. So still:

- Choose the password right after the first start, before a reverse proxy, a port forward or `EMBERLINE_BIND=0.0.0.0` on a public server lets anyone else reach Emberline.
- Do the same after a [password reset](docs/OPERATIONS.md#a-forgotten-password), which opens that page again for an hour. Stop running agents first: Emberline refuses to take a password from its own containers, but a container that connects to the Docker host's published port can arrive from another address (see [Preview ports and the session cookie](#preview-ports-and-the-session-cookie)).

### Without a password at home

Under **Settings → General → Account → Password on your own network** you can turn the question for the password off for browsers on a private network. Everyone in that network can then use Emberline like you, which is about the same as SSH access to the runner, and the second step is not asked for there either. Emberline's own containers and visitors who come through a proxy from the internet still need the password, as far as the proxy says where they come from: leave the question on behind a tunnel or a proxy that sends neither `X-Forwarded-For` nor a header of its own. It changes nothing about the connection, which stays unencrypted without HTTPS.

### Recommended setup

- Keep the default `127.0.0.1` bind and reach Emberline through Tailscale, WireGuard or a TLS reverse proxy (set `EMBERLINE_TRUST_PROXY` to the proxy's address).
- Use fine-grained forge tokens limited to the repositories Emberline works on.
- For an ssh repository, prefer the project's own key (a deploy key of that one repository) over the shared key when the project is all Emberline needs to reach there. Remove an old key from the forge after **New key** or **Delete**, and a key that was ever in the runner's `~/.ssh`, which agents can read.
- Treat the Docker host, the `data` and `keys` volumes and `./backups/` as sensitive, and keep a copy of the secrets key (Settings → Backups → Secrets key, or `EMBERLINE_SECRETS_KEY`) apart from the backups: a backup cannot be restored without it.
