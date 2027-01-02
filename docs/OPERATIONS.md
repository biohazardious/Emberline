# Running an install

Updating, backups, a forgotten password, and how to watch an install.

- [Updating](#updating)
- [Backups](#backups)
- [A forgotten password](#a-forgotten-password)
- [Health, metrics and logs](#health-metrics-and-logs)

## Updating

Restarting the runner stops running agents, so update when none is working. Read the [changelog](../CHANGELOG.md) first: a release that needs more than new images says so.

**Published images:**

```bash
curl -fsSLO https://raw.githubusercontent.com/biohazardious/Emberline/main/deploy/compose.yaml
docker compose pull
docker compose up -d
```

The first line fetches the current compose file, because a release may change it; put your own changes to that file back afterwards. With `EMBERLINE_VERSION` pinned in `.env`, change it before you pull.

**From source:**

```bash
git pull
make upgrade
```

`make upgrade` also fetches the newest Node.js LTS, Ubuntu and Docker engine images. `make up` builds and starts with the ones already on the machine.

`make upgrade-core` rebuilds and restarts core only, and running agents go on. It is enough only for a release that does not need a new runner image.

Core copies the database before it applies a migration. It also refuses a runner image older than its own: it then starts no agent and says "Security update required", so always update both images together.

### The Docker engine

The engine runs `docker:dind-rootless`, the latest stable Docker. The tag alone updates nothing: a newer engine comes only when the image is pulled again and the container is made anew. Do that with every Emberline update, and between releases when Docker has a security fix:

```bash
docker compose pull docker
docker compose up -d docker
```

In a tool such as Dockhand, Portainer or Dockge, redeploy the stack with its option to pull the images again. This restarts the engine: running container previews stop, and agents lose Docker for a moment. Images, containers and volumes stay in the `docker-data` volume.

**Settings → Docker** shows the running version. If a new engine does not start or answer, the page says so with the error, and agents and previews go on without Docker until it is back; `docker compose logs docker` has the reason. To go back, put the last version that worked in place of the tag, for example `image: docker:29.8.2-dind-rootless`, and run `docker compose up -d docker`. After a new major version, read [Docker's release notes](https://docs.docker.com/engine/release-notes/) first: an older engine may not read data a newer one has changed. If it does not, remove the `docker-data` volume; Emberline builds the previews again, but what projects kept in containers' volumes there is lost.

**From an old version:** 0.7.0 added the `ops` service, and 0.3.5 the Docker engine, to the compose file. With an older file, every page says "Update the compose file: the `ops` service is missing" and Emberline starts nothing until it is there.

## Backups

**Settings → Backups** makes, schedules, downloads and restores backups of the database. Restoring makes a backup of the present state, then restarts core on the chosen one (the container's restart policy starts it again). Projects' code and git history live in the workspaces folder and are not in a backup; the second place below gets them too, and the page names the projects that are on this server only.

A new install makes a backup every night at 03:00 and keeps seven; one updated from an earlier version keeps the schedule it had, also when that is none.

**Second place** copies every backup to a folder or to one of your servers from **Settings → Servers** as well, so that a broken disk does not take the backups with it. Emberline keeps as many there as here and deletes only copies it made. A folder on another disk or on the network has to be there in the core container, for example with a `compose.override.yaml` beside the compose file:

```yaml
services:
  core:
    volumes:
      - /mnt/nas/emberline:/backups
```

The folder must be writable for core's user. While the share is not connected, nothing is copied and the page says so.

With **Copy the code too**, on for a place you choose now and off for one chosen before 0.26.0, each project's branches and tags go there as one file, `emberline-code-<project>-<id>.bundle`, renewed whenever one of them changed. Work that is not committed is not in it. **Get code back** on the same page lists these files. **Bring back** puts the code into a project that lost its folder, for example after its backup was restored on a new server, and makes a new project where there is none any more. The file opens without Emberline too:

```bash
git clone emberline-code-shop-1a2b3c4d.bundle shop
```

**Upload a backup** takes one from another Emberline, for example after moving to a new server, and lists it for restoring. If a proxy in front of Emberline refuses large uploads, copy the file into the data volume under its own name instead (`docker compose cp emberline-20261222T100000Z.db core:/data/backups/`).

On the command line, `make backup` takes a consistent snapshot (`VACUUM INTO`, safe while running), keeps the newest `EMBERLINE_BACKUP_KEEP` in the data volume and copies it to `./backups/`.

Core also snapshots the database before applying migrations. `make backup` copies the database only; its secrets are encrypted with the key in the `keys` volume (`/keys/secrets.key`; with an older compose file `/data/secrets.key`) or `EMBERLINE_SECRETS_KEY`. Keep a copy of that key somewhere else, such as a password manager, not next to the backups: Settings → Backups → Secrets key downloads it after asking for your password. Restoring needs the same key.

Snapshots taken before 0.5.0 (`emberline.db.pre-migration-*.bak` and older backups) still hold plaintext secrets; delete them once you no longer need to roll back.

If core stops at start (and keeps restarting) with "Emberline can't read its stored secrets: the secrets key changed or is missing.", put the original key file back (as `/keys/secrets.key` or `/data/secrets.key`) or set the original `EMBERLINE_SECRETS_KEY`; to move the key into the environment, set that variable to the contents of the file. Versions before 0.29.0 look only in `/data`: before you go back to one, run `docker compose exec core cp /keys/secrets.key /data/secrets.key`. If the key is lost, start core once with `EMBERLINE_FORGET_SECRETS=1` (add it to the `core` service's `environment`), enter the cleared secrets again, then remove it.

## A forgotten password

Press **Forgot your password?** on the sign-in page. It shows the command for this install, and the page asks for a new password by itself once the command has run. Projects, tasks and settings are kept; Emberline does not restart. The same command helps when the phone with the codes of the second step is lost and no recovery code is left: it turns the second step off.

The command is `reset-password`, in the `core` container. Any of these runs it:

- in the shell of the `core` container, which TrueNAS, Dockhand, Portainer and similar tools open in the browser: `reset-password`
- in a terminal on the server: `docker exec <core container> reset-password`
- in the folder of your compose file: `docker compose exec -T core reset-password`
- from source, in the repository on the server: `make reset-password`

Versions up to 0.21.0 have no `reset-password` command. There, run `node dist/reset-password.js` in the `core` container instead, restart that container and reload the page.

Stop running agents first if you can, and choose the new password at once: until you do, the first visitor can, for an hour. With `EMBERLINE_INITIAL_PASSWORD` set, restart `core` instead, and that is the password again. See [The first start](../SECURITY.md#the-first-start).

## Health, metrics and logs

- **Health:** `GET /api/health` is the liveness check Docker uses. `GET /api/health/deep` also checks the database, the runner connection, its protocol version and whether its service runs apart from the agents (`runnerSecured`), the ops service (`checks.ops`, and `ops` with its connection, protocol and whether it is secured), the workspaces volume and free disk space, and answers 503 when one fails. Only a signed-in browser sees which one; anyone else gets just `status` (`ok` or `degraded`), which is all a monitor needs.
- **Metrics:** with `EMBERLINE_METRICS_TOKEN` set, `GET /metrics` exposes runs by state, tickets by column, scheduler queue and quota pause, runner connection, database size and HTTP responses.
- **Logs:** structured JSON on stdout: `docker compose logs -f`, or `make logs` from source.
- **Shell:** the runner starts as root, only to make its services' directories. Use `docker compose exec -u node runner bash` to work as the agents' user; files made by root can't be changed by agents or Emberline.
