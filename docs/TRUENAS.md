# Emberline on TrueNAS

You need TrueNAS 24.10 or later, whose apps are Docker Compose files, with a pool chosen for apps.

Emberline is not in TrueNAS's app catalog yet, so for now you install it as a custom app. TrueNAS shows an installation form only for apps of its own catalog and has no setting to add another one.

## Install

1. In TrueNAS, open **System → Shell** and run this. It prints Emberline's compose file, set up for TrueNAS:

   ```bash
   curl -fsSL https://raw.githubusercontent.com/biohazardious/Emberline/main/deploy/compose.yaml | sed \
     -e 's|${EMBERLINE_BIND:-127.0.0.1}|0.0.0.0|g' \
     -e 's|${TZ:-UTC}|Europe/Berlin|g' \
     -e 's|:-4300-4324|:-30742-30766|g' \
     -e 's|:-4325-4349|:-30767-30791|g'
   ```

   Put your own time zone in place of `Europe/Berlin`. The command also opens Emberline to your network, and moves the ports of previews because TrueNAS uses port 4317 itself.

2. Copy the output. Open **Apps → Discover Apps**, then **⋮ → Install via YAML**, name the app `emberline`, paste, and save.
3. Open `http://<address of your TrueNAS>:7420` **right away and choose the admin password**. Whoever opens a new install first chooses it.

If you open Emberline by a name such as `truenas.local`, put it in place of `${EMBERLINE_ALLOWED_HOSTS:-}` first. Read [Security](../SECURITY.md#recommended-setup) before you make it reachable from outside your network.

### Keep the projects in a dataset

By default the projects are in a Docker volume. To see them from TrueNAS and take snapshots of them, create a dataset, give it to user and group `1000`, and add a line like this one to the `sed` command:

```bash
  -e 's|${EMBERLINE_WORKSPACES:-workspaces}|/mnt/tank/emberline|g' -e 's|${EMBERLINE_WORKSPACES:-}|/mnt/tank/emberline|g'
```

### Without the Docker engine

The agents' own Docker engine runs in a privileged container. If your projects do not need Docker, add:

```bash
  -e 's|${EMBERLINE_DOCKER_ENGINE:-1}|0|g'
```

## Update

Make a backup under **Settings → Backups**. Then run the command from step 1 again, with the same changes, and paste its output under **Apps → emberline → Edit**. Do it when no agent is working, because it stops them.

The file uses the `latest` images, and TrueNAS downloads those again only when asked to: `docker pull ghcr.io/biohazardious/emberline-core:latest` and the same for `emberline-runner`, as root in the shell, before you save.

## The catalog app

[`deploy/truenas`](../deploy/truenas) holds the app with the installation form, ready to be proposed for TrueNAS's catalog.
