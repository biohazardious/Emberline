# Emberline images. Everything (dev, test, build, run) happens in containers;
# the host only needs Docker.
#
# Architecture:
#   - Base OS: Ubuntu 26.04 LTS (Resolute Raccoon) + the current Node.js LTS
#   - Zero hardcoded AI CLIs in the image. All AI agent CLIs (Claude Code,
#     Google Antigravity, OpenAI Codex, GitHub Copilot, Aider, etc.)
#     are dynamically installed and updated at runtime inside the persistent
#     `runner-tools` volume (/opt/ai-tools) via the UI Toolchain Manager or
#     automatic startup bootstrap.
#
# Targets:
#   dev     toolbox used by compose.dev.yaml (source bind-mounted, deps in volumes)
#   check   lint + typecheck + test inside the build (used by CI: `make ci`)
#   core    production core (API + static web UI)
#   runner  generic Ubuntu 26.04 LTS runner (ptyd + emberline-hook + emberline-mcp + /opt/ai-tools volume)

ARG UBUNTU_VERSION=26.04
# `lts` follows Node's newest LTS line, so a build with `--pull` (CI always, `make upgrade`) takes its latest
# release with the npm that comes with it. A new line is tested by CI before any image is published.
ARG NODE_VERSION=lts
ARG PNPM_VERSION=10.34.10

# ---------------------------------------------------------------------------
# node_dist: Official Node.js LTS binary distribution
# ---------------------------------------------------------------------------
FROM node:${NODE_VERSION}-bookworm-slim AS node_dist

# ---------------------------------------------------------------------------
# ubuntu_node: Ubuntu 26.04 LTS + Node.js LTS + UID 1000 `node` user
# ---------------------------------------------------------------------------
FROM ubuntu:${UBUNTU_VERSION} AS ubuntu_node
ENV DEBIAN_FRONTEND=noninteractive
COPY --from=node_dist /usr/local /usr/local
RUN groupmod -n node ubuntu \
  && usermod -l node -d /home/node -m ubuntu \
  && mkdir -p /home/node /opt/ai-tools/bin /opt/ai-tools/npm/bin /opt/ai-tools/npm/lib /opt/ai-tools/pipx \
  && chown -R node:node /home/node /opt/ai-tools
# The runner's service users: ptyd (sessions and commands are started as node from it) and browser
# (the agents' headless browser), with no login and no home. emberline-core is the group whose members
# may use the runner's ptyd socket: only core's user, added in the core stage, never an agent.
RUN groupadd -g 1001 ptyd \
  && useradd -u 1001 -g ptyd -M -d /nonexistent -s /usr/sbin/nologin ptyd \
  && groupadd -g 1002 browser \
  && useradd -u 1002 -g browser -M -d /nonexistent -s /usr/sbin/nologin browser \
  && groupadd -g 1500 emberline-core
# apt: retry flaky mirrors (Launchpad answered 503s) and never wait forever on a dead connection.
RUN printf '%s\n' 'Acquire::Retries "5";' 'Acquire::http::Timeout "30";' 'Acquire::https::Timeout "30";' \
    > /etc/apt/apt.conf.d/80-emberline-retries

# ---------------------------------------------------------------------------
# base: Node.js LTS + pnpm + native C++ toolchain (node-pty & better-sqlite3)
# ---------------------------------------------------------------------------
FROM ubuntu_node AS base
ARG PNPM_VERSION
# openssh: the tests clone from a throwaway sshd (core's ssh command; never started in an image).
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ git ca-certificates bash curl \
    openssh-client openssh-server \
  && rm -rf /var/lib/apt/lists/* /etc/ssh/ssh_host_* \
  && mkdir -p /run/sshd
RUN npm install -g pnpm@${PNPM_VERSION}
# Keep the pnpm store at a fixed path so it can be a volume / cache mount.
ENV npm_config_store_dir=/pnpm-store

# ---------------------------------------------------------------------------
# dev: source is bind-mounted at /workspace; every node_modules dir is a named
# volume (see compose.dev.yaml) so nothing is installed on the host.
# The directories are pre-created here so the volumes inherit `node` ownership.
# ---------------------------------------------------------------------------
FROM base AS dev
RUN mkdir -p /pnpm-store /run/emberline /data /workspaces \
    /workspace/node_modules \
    /workspace/apps/core/node_modules \
    /workspace/apps/web/node_modules \
    /workspace/apps/ptyd/node_modules \
    /workspace/packages/protocol/node_modules \
    /workspace/packages/adapter-sdk/node_modules \
    /workspace/packages/adapter-claude/node_modules \
    /workspace/packages/adapter-codex/node_modules \
    /workspace/packages/adapter-opencode/node_modules \
    /workspace/packages/hook/node_modules \
  && chown -R node:node /pnpm-store /run/emberline /data /workspaces /workspace
USER node
WORKDIR /workspace
CMD ["bash"]

# ---------------------------------------------------------------------------
# build: install from the lockfile, compile everything, produce pruned bundles
# ---------------------------------------------------------------------------
FROM base AS build
ENV CI=true
WORKDIR /src
# Manifests first for better layer caching.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
# node-pty is patched (patches/): a session's terminal never reaches another process ptyd starts. Monaco too: a new or
# deleted file has no changed empty line.
COPY patches/ patches/
COPY apps/core/package.json apps/core/
COPY apps/web/package.json apps/web/
COPY apps/ptyd/package.json apps/ptyd/
COPY packages/protocol/package.json packages/protocol/
COPY packages/adapter-sdk/package.json packages/adapter-sdk/
COPY packages/adapter-claude/package.json packages/adapter-claude/
COPY packages/adapter-codex/package.json packages/adapter-codex/
COPY packages/adapter-opencode/package.json packages/adapter-opencode/
COPY packages/hook/package.json packages/hook/
RUN --mount=type=cache,id=emberline-pnpm,target=/pnpm-store pnpm install --frozen-lockfile
COPY . .
# COPY keeps the checkout's modes: one made under a strict umask (a NAS share, 0007) leaves folders
# that only root may enter, and the runner's ptyd (user ptyd) could read neither its own bundle nor,
# in the check stage, the sources. Only what lacks read access is changed; node_modules (installed
# here, already readable) is left alone, so the layer does not copy it again.
RUN find /src -name node_modules -prune -o -type d ! -perm -0555 -exec chmod a+rx {} + \
  -o -type f ! -perm -0444 -exec chmod a+r {} +
RUN pnpm build
# The runner's /etc/ssh/ssh_known_hosts, from the pinned host keys core checks too (one list:
# packages/protocol/src/ssh-known-hosts.ts, which names the sources and the date they were checked).
RUN mkdir -p /out && node --input-type=module -e "\
  import { writeFileSync } from 'node:fs'; \
  import { PINNED_SSH_HOST_KEYS } from '/src/packages/protocol/dist/ssh-known-hosts.js'; \
  const head = '# Pinned SSH host keys of GitHub, GitLab and Bitbucket, written at build from packages/protocol/src/ssh-known-hosts.ts.'; \
  writeFileSync('/out/ssh_known_hosts', [head, ...PINNED_SSH_HOST_KEYS].join('\n') + '\n');"
RUN --mount=type=cache,id=emberline-pnpm,target=/pnpm-store \
  pnpm --filter @emberline/core deploy --prod --legacy /out/core \
  && pnpm --filter @emberline/ptyd deploy --prod --legacy /out/ptyd \
  && pnpm --filter @emberline/hook deploy --prod --legacy /out/hook

# ---------------------------------------------------------------------------
# check: CI gate
# ---------------------------------------------------------------------------
FROM build AS check
RUN pnpm lint && pnpm typecheck && pnpm test

# ---------------------------------------------------------------------------
# runtime base (Ubuntu 26.04 LTS + Node.js LTS + shared tool paths)
# ---------------------------------------------------------------------------
FROM ubuntu_node AS runtime
RUN apt-get update \
  && apt-get install -y --no-install-recommends git ca-certificates libatomic1 openssh-client python3 python3-venv pipx make curl bash \
  && rm -rf /var/lib/apt/lists/*
ENV EMBERLINE_TOOLS_DIR=/opt/ai-tools \
    NPM_CONFIG_PREFIX=/opt/ai-tools/npm \
    PIPX_HOME=/opt/ai-tools/pipx \
    PIPX_BIN_DIR=/opt/ai-tools/bin \
    DOTNET_ROOT=/opt/ai-tools/sdk/dotnet \
    DOTNET_CLI_TELEMETRY_OPTOUT=1 \
    DOTNET_NOLOGO=1 \
    DOTNET_ROLL_FORWARD=Major \
    PATH="/opt/emberline/wrappers:/opt/ai-tools/bin:/opt/ai-tools/npm/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"

# ---------------------------------------------------------------------------
# core
# ---------------------------------------------------------------------------
FROM ubuntu_node AS core
# Core holds the database, tokens and API keys and executes nothing from a workspace: git, builds,
# tests and agent CLIs all run in the runner via ptyd (apps/core/src/command-exec.ts).
# With a forge account the runner's git goes through core's git gateway (/api/internal/git/),
# which adds the token and streams the data; of a push it reads only the command list (branch and
# commit), and core still runs no git and parses no git objects. So the image carries no git, ssh,
# compilers or language toolchains, and nothing from /opt/ai-tools is on PATH.
# libatomic1: Node.js 26 links against it and Ubuntu's base image leaves it out.
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates libatomic1 \
  && rm -rf /var/lib/apt/lists/*
ENV PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin" \
    EMBERLINE_TOOLS_DIR=/opt/ai-tools
ENV NODE_ENV=production \
    EMBERLINE_HOST=0.0.0.0 \
    EMBERLINE_PORT=7420 \
    EMBERLINE_WEB_DIR=/app/public \
    EMBERLINE_DATA_DIR=/data \
    EMBERLINE_SECRETS_KEY_DIR=/keys \
    EMBERLINE_PTYD_SOCKET=/run/emberline/ptyd/ptyd.sock
WORKDIR /app
COPY --from=build --chown=node:node /out/core ./
COPY --from=build --chown=node:node /src/apps/web/dist ./public
# The sign-in page names this command for a forgotten password; it works in any shell of this container.
RUN printf '#!/bin/sh\nexec node /app/dist/reset-password.js\n' > /usr/local/bin/reset-password \
  && chmod 0755 /usr/local/bin/reset-password
# Core's user reaches the runner's ptyd socket through emberline-core (its directory's group); in the
# runner no user is in that group. The ops service's socket is node's, as core is.
RUN usermod -aG emberline-core node \
  && mkdir -p /run/emberline /data /workspaces /opt/ai-tools \
  && chown -R node:node /run/emberline /data /workspaces /opt/ai-tools \
  && install -d -o node -g node -m 0700 /run/emberline-ops /keys
USER node
EXPOSE 7420
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s \
  CMD node -e "fetch('http://127.0.0.1:7420/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "dist/main.js"]

# ---------------------------------------------------------------------------
# runner: Generic Ubuntu 26.04 LTS developer environment.
# AI CLIs are installed dynamically into the persistent /opt/ai-tools volume.
# ---------------------------------------------------------------------------
FROM runtime AS runner
# Besides the usual toolchains: xvfb for desktop apps without a display (Electron, Tauri, Flutter),
# webkit2gtk/GTK/clang/ninja for Tauri and Flutter Linux builds, and the runtime libraries of
# Espressif's ESP32 QEMU (`emberline-sdk install esp-qemu`). Agents have no root to add these later.
#
RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    ca-certificates curl gnupg \
    bash less procps openssh-client \
    build-essential pkg-config cmake \
    golang-go rustc cargo \
    python3-pip python3-venv python3-pytest pipx \
    ripgrep fd-find sqlite3 wget jq zip unzip xz-utils poppler-utils \
    xvfb xauth \
    libwebkit2gtk-4.1-dev librsvg2-dev libayatana-appindicator3-dev libssl-dev libdbus-1-dev libxdo-dev file \
    clang ninja-build libgtk-3-dev \
    libsdl2-2.0-0 libslirp0 \
    fonts-liberation \
  && rm -rf /var/lib/apt/lists/*
# Chromium (open source, not Google Chrome) for the agents' headless browser. Ubuntu ships it only as a
# snap (cannot run in a container), so it comes from the xtradeb PPA; apt pinning takes nothing else from
# it. The PPA key is fetched by its fingerprint and checked against it after the download. When
# Launchpad fails after retries, Playwright's pinned Chromium build (Chrome for Testing, checksum taken
# at pin time) is used instead. CHROMIUM_SOURCE=ppa|playwright forces one source (to test each path).
# The build cache keeps whichever source won until this layer is rebuilt.
ARG XTRADEB_SIGNER_FINGERPRINT=5301FA4FD93244FBC6F6149982BB6851C64F6880
ARG CHROMIUM_SOURCE=auto
ARG PLAYWRIGHT_CHROMIUM_VERSION=160.0.8195.19
ARG PLAYWRIGHT_CHROMIUM_SHA256_AMD64=ba295919382ff9695960754ef033405f1143183b7e2801aeafa73371850e7e88
ARG PLAYWRIGHT_CHROMIUM_SHA256_ARM64=ec3473850f295bdb38f8452a9e98d2e0ec270f2344791545d8e3ad9228248b30
RUN set -eu; \
  case "$CHROMIUM_SOURCE" in auto|ppa|playwright) ;; *) echo "CHROMIUM_SOURCE must be auto, ppa or playwright" >&2; exit 1 ;; esac; \
  retry() { n=1; until "$@"; do \
      [ "$n" -ge 4 ] && return 1; \
      echo "chromium: attempt $n of 4 failed, retrying in $((n * 20))s" >&2; sleep $((n * 20)); n=$((n + 1)); \
    done; }; \
  drop_chromium() { apt-get purge -y chromium chromium-common chromium-sandbox chromium-l10n >/dev/null 2>&1 || true; }; \
  real_chromium() { \
    v="$(dpkg-query -W -f='${Version}' chromium 2>/dev/null)" || return 1; \
    case "$v" in *snap*) echo "chromium: $v is Ubuntu's snap stub, not the PPA build" >&2; return 1 ;; esac; \
    chromium --version 2>/dev/null | grep -Eq '^Chromium [0-9]+\.'; }; \
  ppa_key_ok() { \
    home="$(mktemp -d)"; \
    GNUPGHOME="$home" gpg --batch --show-keys --with-colons /usr/share/keyrings/xtradeb-apps.asc 2>/dev/null \
      | awk -F: -v want="$XTRADEB_SIGNER_FINGERPRINT" '$1 == "pub" { keys++ } $1 == "fpr" && $10 == want { found = 1 } END { exit !(keys == 1 && found) }'; \
    ok=$?; rm -rf "$home"; \
    [ "$ok" -eq 0 ] || { echo "chromium: the PPA key from the keyserver is not $XTRADEB_SIGNER_FINGERPRINT" >&2; rm -f /usr/share/keyrings/xtradeb-apps.asc; return 1; }; }; \
  ppa_attempt() { \
    drop_chromium; \
    curl -fsSL --connect-timeout 20 --max-time 120 \
      "https://keyserver.ubuntu.com/pks/lookup?op=get&options=mr&search=0x${XTRADEB_SIGNER_FINGERPRINT}" \
      -o /usr/share/keyrings/xtradeb-apps.asc \
    && ppa_key_ok \
    && apt-get update --error-on=any \
    && apt-get install -y --no-install-recommends chromium \
    && real_chromium; }; \
  playwright_install() { \
    rm -f /etc/apt/sources.list.d/xtradeb-apps.sources /etc/apt/preferences.d/xtradeb-chromium /usr/share/keyrings/xtradeb-apps.asc; drop_chromium; \
    case "$(dpkg --print-architecture)" in \
      amd64) plat=linux64; sha="$PLAYWRIGHT_CHROMIUM_SHA256_AMD64" ;; \
      arm64) plat=linux-arm64; sha="$PLAYWRIGHT_CHROMIUM_SHA256_ARM64" ;; \
      *) echo "no Playwright Chromium for $(dpkg --print-architecture)" >&2; return 1 ;; \
    esac; \
    [ -n "$sha" ] || { echo "chromium: no pinned sha256 for chrome-$plat.zip" >&2; return 1; }; \
    retry apt-get update --error-on=any || return 1; \
    apt-get install -y --no-install-recommends unzip libnss3 libnspr4 libatk1.0-0t64 libatk-bridge2.0-0t64 libcups2t64 libdrm2 libxkbcommon0 \
      libxcomposite1 libxdamage1 libxfixes3 libxrandr2 libgbm1 libpango-1.0-0 libcairo2 libasound2t64 libatspi2.0-0t64 libdbus-1-3 \
      libglib2.0-0t64 libx11-6 libxcb1 libxext6 || { echo "chromium: installing the runtime libraries failed" >&2; return 1; }; \
    tmp="$(mktemp -d)" || { echo "chromium: mktemp failed" >&2; return 1; }; \
    curl -fsSL --proto '=https' --proto-redir '=https' --retry 5 --retry-all-errors --connect-timeout 20 --max-time 900 -o "$tmp/chrome.zip" \
      "https://cdn.playwright.dev/builds/cft/${PLAYWRIGHT_CHROMIUM_VERSION}/${plat}/chrome-${plat}.zip" \
      || { echo "chromium: downloading chrome-${plat}.zip failed" >&2; return 1; }; \
    echo "$sha  $tmp/chrome.zip" | sha256sum -c - || { echo "chromium: sha256 mismatch for chrome-${plat}.zip" >&2; return 1; }; \
    rm -rf /opt/chromium && mkdir -p /opt/chromium && unzip -q "$tmp/chrome.zip" -d /opt/chromium \
      || { echo "chromium: unpacking chrome-${plat}.zip failed" >&2; return 1; }; \
    rm -rf "$tmp"; \
    ln -sf "/opt/chromium/chrome-${plat}/chrome" /usr/bin/chromium || return 1; \
    if ldd "/opt/chromium/chrome-${plat}/chrome" | grep 'not found' >&2; then echo "chromium: missing shared libraries (see above)" >&2; return 1; fi; }; \
  src=; \
  if [ "$CHROMIUM_SOURCE" != playwright ]; then \
    . /etc/os-release; \
    printf 'Types: deb\nURIs: https://ppa.launchpadcontent.net/xtradeb/apps/ubuntu\nSuites: %s\nComponents: main\nSigned-By: /usr/share/keyrings/xtradeb-apps.asc\n' "$VERSION_CODENAME" \
      > /etc/apt/sources.list.d/xtradeb-apps.sources; \
    printf 'Package: *\nPin: release o=LP-PPA-xtradeb-apps\nPin-Priority: -1\n\nPackage: chromium chromium-common chromium-sandbox chromium-l10n\nPin: release o=LP-PPA-xtradeb-apps\nPin-Priority: 700\n' \
      > /etc/apt/preferences.d/xtradeb-chromium; \
    if retry ppa_attempt; then src=ppa; \
    elif [ "$CHROMIUM_SOURCE" = ppa ]; then echo "chromium: the PPA failed 4 times (CHROMIUM_SOURCE=ppa)" >&2; exit 1; \
    else echo "chromium: the PPA failed 4 times; using Playwright's pinned build" >&2; fi; \
  fi; \
  if [ -z "$src" ]; then playwright_install || exit 1; src=playwright; fi; \
  mkdir -p /opt/emberline && echo "$src" > /opt/emberline/chromium-source; \
  rm -rf /var/lib/apt/lists/*; \
  echo "chromium source: $src"; \
  chromium --version
# Headless browser MCP server wired by adapter-claude (`playwright-mcp`). Installed into /usr/local,
# not the runner-tools volume, so it is versioned with the image and cannot be shadowed by a stale volume.
ARG PLAYWRIGHT_MCP_VERSION=0.0.88
RUN npm install -g --prefix /usr/local --no-fund --no-audit @playwright/mcp@${PLAYWRIGHT_MCP_VERSION} \
  && test -x /usr/local/bin/playwright-mcp
# Docker CLI with the compose and buildx plugins, for the isolated engine (compose service
# `docker`, on by default). The runner has no daemon and never sees the host's socket: core sets
# DOCKER_HOST per run while the sidecar answers. Static binaries at exact versions, each
# with its checksums; `pnpm tools update` changes both (docker/compose and docker/buildx publish
# theirs; the CLI tarball's are taken at that moment).
# Compose >= 2.24 is required for `!override` (compose previews); compose v5 builds through buildx.
ARG DOCKER_CLI_VERSION=29.10.2
ARG DOCKER_COMPOSE_VERSION=5.8.1
ARG DOCKER_BUILDX_VERSION=0.39.1
RUN set -eu; \
  case "$(dpkg --print-architecture)" in \
    amd64) arch=x86_64; goarch=amd64; \
      cli_sha=6813af07af22b513006ef8c5a06ce9de8e19342274fdd300999ebd11ef5501d9; \
      compose_sha=cf2713394ca63900da5d00e0be12045634cea93a504e1ab2f2ae24eed7f2d359; \
      buildx_sha=903090816da68f8bc1a2ff5346dd163a5adacfce4548d003c75df42cd47a9bf4 ;; \
    arm64) arch=aarch64; goarch=arm64; \
      cli_sha=99b00c61e432feedd1c723fb95c9d8b639e7d46948d527346764f467611d205f; \
      compose_sha=e169103deb35aa6633a78eca0a2a0658275d573dd689a33c839c71badfa00cce; \
      buildx_sha=05c88e0f9152825e609a1cdb391faf14d5f94d23d071eaecb87bae69d98da8b8 ;; \
    *) echo "no pinned Docker CLI for $(dpkg --print-architecture)" >&2; exit 1 ;; \
  esac; \
  tmp="$(mktemp -d)"; \
  curl -fsSL -o "$tmp/docker.tgz" "https://download.docker.com/linux/static/stable/${arch}/docker-${DOCKER_CLI_VERSION}.tgz"; \
  curl -fsSL -o "$tmp/docker-compose" "https://github.com/docker/compose/releases/download/v${DOCKER_COMPOSE_VERSION}/docker-compose-linux-${arch}"; \
  curl -fsSL -o "$tmp/docker-buildx" "https://github.com/docker/buildx/releases/download/v${DOCKER_BUILDX_VERSION}/buildx-v${DOCKER_BUILDX_VERSION}.linux-${goarch}"; \
  printf '%s  %s\n' "$cli_sha" "$tmp/docker.tgz" "$compose_sha" "$tmp/docker-compose" "$buildx_sha" "$tmp/docker-buildx" | sha256sum -c -; \
  tar -xzf "$tmp/docker.tgz" -C "$tmp" docker/docker; \
  install -m 0755 "$tmp/docker/docker" /usr/local/bin/docker; \
  install -d /usr/local/lib/docker/cli-plugins; \
  install -m 0755 "$tmp/docker-compose" "$tmp/docker-buildx" /usr/local/lib/docker/cli-plugins/; \
  rm -rf "$tmp"; \
  docker --version; docker compose version; docker buildx version
# SDKs that `emberline-sdk` installs into the runner-tools volume, at fixed paths. Tests of a project
# made for an older .NET run on the installed one (DOTNET_ROLL_FORWARD).
ENV JAVA_HOME=/opt/ai-tools/sdk/jdk \
    ANDROID_HOME=/opt/ai-tools/sdk/android \
    ANDROID_SDK_ROOT=/opt/ai-tools/sdk/android \
    PATH="/opt/emberline/wrappers:/opt/ai-tools/bin:/opt/ai-tools/npm/bin:/opt/ai-tools/sdk/jdk/bin:/opt/ai-tools/sdk/maven/bin:/opt/ai-tools/sdk/dotnet:/opt/ai-tools/sdk/android/cmdline-tools/latest/bin:/opt/ai-tools/sdk/android/platform-tools:/opt/ai-tools/sdk/flutter/bin:/opt/ai-tools/sdk/esp-qemu/bin:/opt/ai-tools/sdk/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
# Gradle and .NET keep build servers running that the next build of any project uses. Here such a server
# is kept inside the project it was started in, so it could not read another one: every build has its own.
ENV GRADLE_OPTS=-Dorg.gradle.daemon=false \
    MSBUILDDISABLENODEREUSE=1 \
    UseSharedCompilation=false
ENV SHELL=/bin/bash \
    PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium \
    EMBERLINE_PTYD_SOCKET=/run/emberline/ptyd/ptyd.sock
COPY --from=build /out/ptyd /opt/emberline/ptyd
COPY --from=build /out/hook /opt/emberline/hook
COPY --from=build /src/packages/adapter-opencode/runner /opt/emberline/opencode
# The browser daemon's script and the Playwright hook preloaded into the agents' node processes
# (written by core's build): root's, so no agent can replace them. The daemon runs as browser.
# (COPY --chmod gives the directory it makes 0644 too: the RUN below makes it 0755.)
COPY --from=build --chown=root:root --chmod=0644 \
  /src/apps/core/dist/browser/browser-daemon.mjs /src/apps/core/dist/browser/playwright-hook.cjs \
  /opt/emberline/browser/
# GitHub's, GitLab's and Bitbucket's published SSH host keys (written in the build stage): core's
# ssh never asks about an unknown key (apps/core/src/git-exec.ts), so these hosts work without
# trusting one on first use.
COPY --from=build --chmod=0644 /out/ssh_known_hosts /etc/ssh/ssh_known_hosts
RUN chmod +x /opt/emberline/hook/dist/main.js /opt/emberline/hook/dist/mcp.js /opt/emberline/hook/dist/browser-mcp.js /opt/emberline/hook/dist/tools-mcp.js \
  && chmod 0755 /opt/emberline/browser \
  && ln -sf /opt/emberline/hook/dist/main.js /usr/local/bin/emberline-hook \
  && ln -sf /opt/emberline/hook/dist/mcp.js /usr/local/bin/emberline-mcp \
  && ln -sf /opt/emberline/hook/dist/browser-mcp.js /usr/local/bin/emberline-browser-mcp \
  && ln -sf /opt/emberline/hook/dist/tools-mcp.js /usr/local/bin/emberline-tools-mcp \
  && mkdir -p /opt/emberline/wrappers \
  && cp /opt/emberline/hook/wrappers/* /opt/emberline/opencode/* /opt/emberline/wrappers/ \
  && chmod +x /opt/emberline/wrappers/* \
  && ln -sf /opt/emberline/wrappers/agy /opt/emberline/wrappers/antigravity \
  && mkdir -p /workspaces /opt/ai-tools/bin /opt/ai-tools/npm/bin /opt/ai-tools/pipx /opt/ai-tools/sdk \
  && chown -R node:node /workspaces /opt/ai-tools \
  && install -d -o root -g root -m 0755 /run/emberline \
  && install -d -o ptyd -g emberline-core -m 2750 /run/emberline/ptyd \
  && install -d -o browser -g browser -m 0755 /run/emberline/browser \
  && install -d -o node -g node -m 0755 /run/emberline/agent-events \
  && install -d -o ptyd -g ptyd -m 0755 /run/emberline/certificates \
  && mkdir -p /etc/chromium/policies /etc/opt/chrome_for_testing/policies \
  && ln -s /run/emberline/certificates/browser /etc/chromium/policies/managed \
  && ln -s /run/emberline/certificates/browser /etc/opt/chrome_for_testing/policies/managed \
  && install -d -o node -g node -m 0700 /run/emberline-ops \
  && install -d -o ptyd -g ptyd -m 0700 /var/log/emberline \
  && mkdir -p /opt/emberline/docker/config /opt/emberline/docker/buildx/instances /opt/emberline/docker/buildx/defaults \
    /opt/emberline/docker/buildx/activity /opt/emberline/docker/buildx/refs \
  && touch /opt/emberline/docker/buildx/.lock \
  && chown node:node /opt/emberline/docker/buildx/activity /opt/emberline/docker/buildx/refs /opt/emberline/docker/buildx/.lock \
  && chmod 0600 /opt/emberline/docker/buildx/.lock
# /opt/emberline/docker: the Docker CLI's config and buildx directories for Emberline's own commands
# (DOCKER_CLI_ENV in apps/core/src/command-exec.ts), root's so no agent can add a plugin, a config or
# a builder; buildx may write only its lock, activity times and build records.
# /run/emberline (the ptyd-socket volume) is laid out as the entrypoint makes it afresh on every
# start: ptyd's socket directory (setgid, group emberline-core: core may connect, agents may not), the
# browser daemon's, the one where the agents' Playwright hook reports to it, and the certificates added
# in Settings. Chromium trusts those through its managed policies, whose folder is a link to them (one
# for Ubuntu's build, one for Playwright's). /run/emberline-ops is
# the ops service's socket (the ops-socket volume; ops-entrypoint.sh, `user: node`).
# The container starts as root: the entrypoint makes those directories, then runs ptyd as ptyd, which
# starts every agent as node. `docker compose exec runner …` is therefore root; use `exec -u node`
# for the runner's user.
WORKDIR /workspaces
# Healthy once ptyd answers and says it is secured (core waits for it). The ops service: `runner-health.sh ops`.
HEALTHCHECK --interval=10s --timeout=3s --start-period=5s CMD ["/opt/emberline/wrappers/runner-health.sh"]
CMD ["/opt/emberline/wrappers/runner-entrypoint.sh"]
