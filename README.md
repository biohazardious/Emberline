# Emberline

**A workbench for AI coding agents, on your own server.** Write down what should be done, and an agent does it on its own branch. You answer its questions, review the changes and merge them, from a computer or a phone.

Emberline runs the real command-line agents (Claude Code, Codex, Antigravity, GitHub Copilot, OpenCode, Aider) with your own accounts, API keys or models. It adds what they lack on their own: a task board, a queue that waits out usage limits, reviews, checks and notifications.

![Home: a question from an agent, a finished task to review, one still being worked on and one that is merged](docs/images/home.png)

> [!NOTE]
> **Early preview (0.x).** The author uses Emberline every day, but it is young. Expect rough edges, and back up before you update.

> [!IMPORTANT]
> **One install is for one person and that person's own accounts.** Emberline is not a hosted service and has no account sharing. It is an independent project, **not affiliated with or endorsed by** Anthropic, OpenAI, Google or GitHub.

[Install](#install) · [Agents](#agents) · [Update](#update) · [Security](#security) · [Documentation](#documentation)

## What it does

**Tasks**

- Each task gets an agent, a branch and a folder of its own, so several can work on one project at the same time.
- Tasks can depend on each other, come from GitHub, GitLab or Gitea issues, start on a schedule, or be planned from an idea.
- **Personas** such as Coder, Architect or QA decide which agent and model does what. You can add your own, and let the next agent take over when one fails.
- When a usage limit is reached, work waits and goes on by itself after the reset.
- Agents keep running while you close the browser or while Emberline's web part restarts.

**Review**

- See what an agent did, its changes and its terminal on one page, and send comments on single lines back to it.
- Build, lint and test checks run before a merge, as do checks for secrets and leftover debug code. Work that passes can merge by itself or wait for you.
- An agent can test your app in a real browser while you watch or take over. Previews run each branch, also with your project's own compose file.
- The **Git** page pulls, pushes, compares, undoes and publishes releases.

**Overview**

- **Home** lists what needs you, what is ready to review and what runs now, in all projects.
- **The assistant** turns a request in your own words into tasks, and starts them when you agree. It runs your app, merges, pushes, schedules and changes settings the same way.
- **Deploy to your own server** over SSH, and get the version from before back when the new one does not start.
- Each task shows its tokens and, for API keys, an estimated cost. Home shows how much of your limits is used and what the month cost. A monthly limit pauses work on API keys.
- Notifications reach your browser or phone, with quiet hours. The interface is in English and Turkish.

| The board                                                      | Reviewing a change                                               | On a phone                                                          |
| -------------------------------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------- |
| ![The task board, from backlog to done](docs/images/board.png) | ![The changes of a task, ready to merge](docs/images/review.png) | <img src="docs/images/phone.png" alt="Home on a phone" width="150"> |

## Install

You need a Linux host (x86-64) with **Docker** and Compose v2.

```bash
mkdir emberline && cd emberline
curl -fsSLO https://raw.githubusercontent.com/biohazardious/Emberline/main/deploy/compose.yaml
docker compose up -d
```

Then open <http://127.0.0.1:7420> **right away and choose the admin password**. There is no setup token and no default password: whoever opens a new install first, within an hour of the start, chooses it. So do this before the install can be reached from your network or the internet, or set `EMBERLINE_INITIAL_PASSWORD` in `.env` before the first start.

The introduction then explains what is what and takes you through the rest. You can skip it, and open it again from **Help**:

1. **Set up an agent** under **Settings → Agents**: install it, then sign in with your account or save an API key. To use only models of your own, add your server under **Settings → Local models** instead.
2. **Add a project**: a new idea, a Git address or a folder.
3. **Start the first task.**

Good to know:

- Emberline listens only on the machine it runs on. To open it from other devices, see [Security](#security) first, then set `EMBERLINE_BIND` in a file named `.env` beside `compose.yaml`. If you open it by a host name, add that name to `EMBERLINE_ALLOWED_HOSTS`.
- Set `TZ` there too, for example `TZ=Europe/Berlin`, so that the reset times of usage limits are read correctly.
- For Kubernetes there is a [Helm chart](deploy/helm/emberline/README.md).
- `compose.yaml` also works in Portainer and Dockge, and [on TrueNAS](docs/TRUENAS.md) as a custom app.
- It starts a separate Docker engine for the agents, in a privileged container. `EMBERLINE_DOCKER_ENGINE=0` turns it off; the [guide](docs/GUIDE.md#docker-engine) explains the trade.

[All settings](docs/CONFIGURATION.md) are listed in the documentation.

<details>
<summary><b>Build from source instead</b></summary>

This also needs `git` and `make`; everything else runs in Docker.

```bash
git clone https://github.com/biohazardious/Emberline.git
cd Emberline
cp .env.example .env     # optional: address, port, time zone
make up
```

`make help` lists the other commands.

</details>

## Agents

You install and update the agents you want under **Settings → Agents**. Claude Code is the one tested most; the others are **experimental**.

| Agent              | Signs in with                    | Models on your own server | Uses the live browser | Reports tokens |
| ------------------ | -------------------------------- | ------------------------- | --------------------- | -------------- |
| **Claude Code**    | Claude subscription or API key   | Experimental              | Yes                   | Yes            |
| **Codex**          | ChatGPT account or API key       | Yes                       | Yes                   | Yes            |
| **Antigravity**    | Google account or Gemini API key | No                        | Yes                   | Yes            |
| **GitHub Copilot** | GitHub account                   | No                        | Yes                   | No             |
| **OpenCode**       | Only for your own server         | Yes (recommended)         | Yes                   | Yes            |
| **Aider**          | API keys                         | Yes                       | No                    | No             |

**Check each provider's terms.** Emberline runs the official programs with your own sign-in, but whether a subscription may be used this way is up to the provider. An API key is the safest choice.

- **Claude Code:** Anthropic allows running the unmodified program with your own subscription. The plans are made for ordinary personal use, so keep the number of automatic runs reasonable.
- **Antigravity:** Google's terms allow other programs to run its unmodified command-line tool, which is what Emberline does. They forbid using its sign-in in other software, and Google has suspended accounts for that, so Emberline asks you to accept the risk before you can turn it on.

The note on Claude Code was last checked on 2026-10-16, the one on Antigravity on 2026-12-24. Terms change without notice.

## Update

Update when no agent is working, because it stops running agents. In the folder of your `compose.yaml`:

```bash
curl -fsSLO https://raw.githubusercontent.com/biohazardious/Emberline/main/deploy/compose.yaml
docker compose pull
docker compose up -d
```

The first line replaces the file, so put your own changes to it back afterwards. From source, use `git pull && make upgrade`. Your projects, sign-ins and settings stay, and the database is copied before it changes.

Read the [changelog](CHANGELOG.md) before you update. Backups, restoring them and a forgotten password are covered in [Running an install](docs/OPERATIONS.md).

## Security

Emberline gives AI agents a shell, your Git access and your sign-ins. **Protect it like SSH access to the machine it runs on.**

- **Keep it private.** Reach it through a VPN such as Tailscale or WireGuard, or a reverse proxy with HTTPS. Over plain HTTP, your password crosses the network unencrypted.
- **Agents share one container.** They can read each other's projects and the agents' sign-ins there. Don't run projects you don't trust beside ones you do.
- **The Docker engine for agents is privileged.** It runs without root and never gets the host's own Docker socket. Turn it off if you don't need it.
- **Previews have no password at first.** Whoever can reach their ports (4300 to 4349) can open them. You can set one under **Settings → General**.
- **What is protected:** Emberline's own database and its Git and Docker commands run apart from the agents, and stored keys are encrypted.

[SECURITY.md](SECURITY.md) has the whole picture, how to verify the images, and how to report a vulnerability.

## Documentation

| Page                                     | What it covers                                                                                                                           |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| [Guide](docs/GUIDE.md)                   | Git page, issues and repositories, analysis, Docker engine, local models, phone and notifications, desktop, mobile and embedded projects |
| [Configuration](docs/CONFIGURATION.md)   | Every environment variable, and the file that prepares, previews and checks a project                                                    |
| [Running an install](docs/OPERATIONS.md) | Updating, backups, a forgotten password, health checks and metrics                                                                       |
| [TrueNAS](docs/TRUENAS.md)               | Installing Emberline as an app on TrueNAS                                                                                                |
| [Security](SECURITY.md)                  | What is protected and what isn't, and a recommended setup                                                                                |
| [Design](docs/DESIGN.md)                 | How Emberline is built, and why                                                                                                          |
| [Changelog](CHANGELOG.md)                | What changed in each version                                                                                                             |

## Contributing

Development runs in Docker too: `make dev` starts it at <http://localhost:5173>, and `make check` runs the linter, type check, tests and build. [CONTRIBUTING.md](CONTRIBUTING.md) explains the rest, [docs/TESTING.md](docs/TESTING.md) the tests, and [docs/TRANSLATING.md](docs/TRANSLATING.md) how to add a language.

## License

[GNU AGPL v3.0 or later](LICENSE). If you run a changed Emberline as a network service, you must offer its source code to the people who use it.

[`packages/protocol`](packages/protocol/LICENSE), [`packages/adapter-sdk`](packages/adapter-sdk/LICENSE) and [`packages/adapter-opencode`](packages/adapter-opencode/LICENSE) are under Apache-2.0, so adapters for other agents can use any license. The agents themselves are their makers' software under their own terms, and are not part of the images.
