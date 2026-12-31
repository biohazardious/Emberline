/**
 * Compose previews (worktree.yml v2): the `docker compose` command lines Emberline runs in the
 * runner against the Docker engine sidecar, the port override, and parsing of what compose prints.
 *
 * Where the override lives: nowhere on disk. The project's compose file sits in the worktree, which
 * the agent edits; anything Emberline wrote next to it (or anywhere the runner user can write, which
 * is also the agent's user) could be changed between writing and `up`. So the override goes to
 * compose on stdin (`-f -`) from an environment variable of the one `sh` process that runs compose
 * (ptyd `exec` has no stdin). The project name is always `-p emberline-<run8>-preview` from the run
 * id: a `name:` in the compose file or `COMPOSE_PROJECT_NAME` in the worktree's `.env` cannot pick it.
 */
import path from 'node:path';
import type { ComposePreviewLimits } from '@emberline/protocol';
import { RUNNER_BIN } from '../command-exec.js';
import { clipText, stripControlChars } from '../text/control-chars.js';

/** Variable that carries the override YAML to the `sh -c` wrapper (see {@link composeShell}). */
export const COMPOSE_OVERRIDE_ENV = 'EMBERLINE_COMPOSE_OVERRIDE';
/** At most this much of `docker compose logs` reaches the API. */
export const COMPOSE_LOGS_MAX_CHARS = 2000;
export const COMPOSE_LOGS_TAIL_LINES = 200;

/** `docker compose -p <project> -f <file>`: the project's own file, relative to the worktree. */
function base(project: string, file: string): string[] {
  return ['compose', '-p', project, '-f', file];
}

/**
 * The project's compose file as compose resolves it (JSON), in every profile: the services whose
 * host ports the override resets, and the names the isolation check reads (compose-isolation.ts).
 */
export function composeStackConfigArgs(project: string, file: string): string[] {
  return [...base(project, file), '--profile', '*', 'config', '--format', 'json'];
}

/** What compose prints when a published host port is taken in the engine. */
export function isPortConflict(output: string): boolean {
  return /port is already allocated|address already in use/i.test(output);
}

/**
 * Builds and starts `service` (and what it depends on) from {@link composeUpInput} on stdin. The
 * project's own file is not read again: an agent could have changed it since it was checked. Its
 * folder stays the project directory (the `.env` there).
 */
export function composeUpArgs(project: string, file: string, service: string): string[] {
  return [
    'compose',
    '-p',
    project,
    '--project-directory',
    path.posix.dirname(file),
    '-f',
    '-',
    'up',
    '-d',
    '--build',
    '--',
    service,
  ];
}

/** What `up` reads: the configuration that was checked, as compose printed it, then the override. */
export function composeUpInput(config: string, override: string): string {
  return `${config.trimEnd()}\n---\n${override}`;
}

/** Characters in one variable: Linux takes at most 128 KiB each, and a character is up to 3 bytes. */
const INPUT_PART_CHARS = 40_000;

/** The variables that carry `input` to {@link composeShell}, cut where one would be too long. */
export function composeInputEnv(input: string): Record<string, string> {
  const env: Record<string, string> = {};
  let at = 0;
  for (let part = 1; part === 1 || at < input.length; part++) {
    let end = Math.min(at + INPUT_PART_CHARS, input.length);
    // Never between the two halves of one character.
    if (end < input.length && /[\ud800-\udbff]/.test(input.charAt(end - 1))) end -= 1;
    env[inputVariable(part)] = input.slice(at, end);
    at = end;
  }
  return env;
}

function inputVariable(part: number): string {
  return part === 1 ? COMPOSE_OVERRIDE_ENV : `${COMPOSE_OVERRIDE_ENV}_${part}`;
}

/**
 * Every container of the project, one JSON object per line (compose ≥ 2.21) or one array (older).
 * By project name only, like `logs` and `down`: status keeps working when the file changed.
 */
export function composePsArgs(project: string): string[] {
  return ['compose', '-p', project, 'ps', '--all', '--format', 'json'];
}

/** The last lines of one service's output, or (no `service`) of every service in the project. */
export function composeLogsArgs(project: string, service?: string): string[] {
  return [
    'compose',
    '-p',
    project,
    'logs',
    '--no-color',
    '--tail',
    String(COMPOSE_LOGS_TAIL_LINES),
    ...(service ? ['--', service] : []),
  ];
}

/**
 * Stops the project's containers. Only the project name, no file: it works when the agent deleted or
 * broke the compose file. `volumes` (cleanup) also removes its named volumes, `images` (cleanup) the
 * images it built (`--rmi local`: those without a tag of their own; pulled images stay).
 */
export function composeDownArgs(
  project: string,
  { volumes = false, images = false }: { volumes?: boolean; images?: boolean } = {},
): string[] {
  return [
    'compose',
    '-p',
    project,
    'down',
    ...(volumes ? ['-v'] : []),
    ...(images ? ['--rmi', 'local'] : []),
    '--remove-orphans',
  ];
}

/**
 * Runs `docker <args>` with the input of {@link composeInputEnv} on stdin (`parts`: how many variables
 * it has). It never appears in the command line. The image's sh and Docker CLI by their paths (see
 * SYSTEM_PATH): a `docker` planted earlier on the runner's PATH never runs.
 */
export function composeShell(args: string[], parts = 1): { file: string; args: string[] } {
  const input = Array.from({ length: parts }, (_, i) => `"$${inputVariable(i + 1)}"`).join(' ');
  return {
    file: RUNNER_BIN.sh,
    args: ['-c', `printf '%s' ${input} | exec ${RUNNER_BIN.docker} "$@"`, 'sh', ...args],
  };
}

/**
 * The override: the preview service publishes exactly `<hostPort>:<port>` (`!override` drops the
 * project's own fixed host ports), and every other service publishes none (`!reset`), so two runs'
 * projects never claim the same port in the engine. Every service gets the preview limits, whatever
 * the file sets: `cpus` and `mem_limit` plus the same values under `deploy.resources.limits` (compose
 * refuses the two when they differ, and a `memory` there that is not a string), and `memswap_limit` equal to the memory (no swap on top).
 * `memory` (MB, by service) replaces the memory limit for the services it names.
 * `urls` go into every service's environment: the addresses of the other projects the stack uses.
 * Fixed `container_name`s and volume or network names are refused before this runs
 * (compose-isolation.ts). Names are JSON-quoted (valid YAML keys).
 */
export function composeOverrideYaml(opts: {
  service: string;
  port: number;
  hostPort: number;
  services: readonly string[];
  limits: Pick<ComposePreviewLimits, 'cpus' | 'memoryMb'>;
  memory?: Readonly<Record<string, number>>;
  urls?: Readonly<Record<string, string>>;
}): string {
  const cpus = String(opts.limits.cpus);
  const urls = Object.entries(opts.urls ?? {});
  const lines = ['services:'];
  for (const name of new Set([...opts.services, opts.service])) {
    const memory = (opts.memory?.[name] ?? opts.limits.memoryMb) * 1024 * 1024;
    lines.push(`  ${JSON.stringify(name)}:`);
    lines.push(
      name === opts.service
        ? `    ports: !override [${JSON.stringify(`${opts.hostPort}:${opts.port}`)}]`
        : '    ports: !reset []',
    );
    if (urls.length > 0) {
      lines.push('    environment:');
      for (const [name, url] of urls) lines.push(`      ${name}: ${JSON.stringify(url)}`);
    }
    lines.push(
      `    cpus: ${cpus}`,
      `    mem_limit: ${memory}`,
      `    memswap_limit: ${memory}`,
      '    deploy:',
      '      resources:',
      '        limits: !override',
      `          cpus: ${JSON.stringify(cpus)}`,
      `          memory: ${JSON.stringify(String(memory))}`,
    );
  }
  return `${lines.join('\n')}\n`;
}

export interface ComposeContainer {
  service: string;
  state: string;
  health: string;
  exitCode: number | null;
}

/** `ps --format json`: NDJSON (compose ≥ 2.21, v5 included) or one JSON array (older); bad lines skipped. */
export function parseComposePs(stdout: string): ComposeContainer[] {
  const text = stdout.trim();
  if (text === '') return [];
  const rows: unknown[] = [];
  const take = (value: unknown) => (Array.isArray(value) ? rows.push(...value) : rows.push(value));
  try {
    take(JSON.parse(text));
  } catch {
    for (const line of text.split('\n')) {
      try {
        take(JSON.parse(line));
      } catch {
        // not JSON: compose warnings go to stderr, but be lenient
      }
    }
  }
  return rows.flatMap((row) => {
    if (!row || typeof row !== 'object') return [];
    const r = row as Record<string, unknown>;
    if (typeof r.Service !== 'string') return [];
    return [
      {
        service: r.Service,
        state: typeof r.State === 'string' ? r.State.toLowerCase() : '',
        health: typeof r.Health === 'string' ? r.Health.toLowerCase() : '',
        exitCode: typeof r.ExitCode === 'number' ? r.ExitCode : null,
      },
    ];
  });
}

/**
 * Whether `ps --all` says the project has no container: true for empty output (or an empty JSON
 * array), false when it lists one; null for output that is not compose's JSON, which never means gone.
 */
export function composePsGone(stdout: string): boolean | null {
  const text = stdout.trim();
  if (text === '' || text === '[]') return true;
  return parseComposePs(text).length > 0 ? false : null;
}

/**
 * The preview service's state: `running` (a container runs and is not unhealthy), `starting`
 * (created or restarting, or health still `starting`), `stopped` (exited or dead), `missing`.
 */
export function composeServiceState(
  containers: readonly ComposeContainer[],
  service: string,
): 'running' | 'starting' | 'stopped' | 'missing' {
  const own = containers.filter((c) => c.service === service);
  if (own.length === 0) return 'missing';
  if (own.some((c) => c.state === 'running' && c.health !== 'starting' && c.health !== 'unhealthy'))
    return 'running';
  if (own.some((c) => ['created', 'restarting', 'running'].includes(c.state))) return 'starting';
  return 'stopped';
}

// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b[@-_]/g;

/**
 * The end of what the project's containers or build printed, fit for the API: no colour or control
 * sequences, at most {@link COMPOSE_LOGS_MAX_CHARS}. It is untrusted output; callers label it so.
 */
export function composeOutputTail(text: string, max = COMPOSE_LOGS_MAX_CHARS): string {
  const clean = stripControlChars(text.replace(ANSI, '').replace(/\r\n?/g, '\n')).trimEnd();
  if (clean.length <= max) return clean;
  return `…${clipText(clean.slice(clean.length - (max - 1)), max - 1)}`;
}

/** An HTTP status from `curl -w %{http_code}`: any real status means the server answers. */
export function answeredHttp(stdout: string): boolean {
  const code = Number(stdout.trim());
  return Number.isInteger(code) && code >= 100 && code <= 599;
}

/**
 * The engine's name on the compose network (`docker` from `tcp://docker:2376`): a published preview
 * port answers there from the runner, the same port the host publishes.
 */
export function engineHostName(dockerHost: string): string {
  try {
    return new URL(dockerHost.replace(/^tcp:/i, 'http:')).hostname || 'docker';
  } catch {
    return 'docker';
  }
}

/** Every compose project the engine knows, running or not (the GC sweep). */
export function composeLsArgs(): string[] {
  return ['compose', 'ls', '-a', '--format', 'json'];
}

/**
 * Every container of every compose project in the engine, one JSON object per line (the Docker
 * page groups them by their `com.docker.compose.project` label).
 */
export function dockerPsArgs(): string[] {
  return ['ps', '-a', '--filter', 'label=com.docker.compose.project', '--format', '{{json .}}'];
}

/** The engine's disk use (images, containers, volumes, build cache), one JSON object per line. */
export function systemDfArgs(): string[] {
  return ['system', 'df', '--format', '{{json .}}'];
}

/** Which container limits the engine can enforce (`parseEngineLimits` reads it). */
export function engineLimitsArgs(): string[] {
  return ['info', '--format', '{"memory":{{json .MemoryLimit}},"cpu":{{json .CPUCfsQuota}}}'];
}

/** Project names from `compose ls --format json` (one array); anything else gives none. */
export function parseComposeLs(stdout: string): string[] {
  try {
    const rows: unknown = JSON.parse(stdout.trim() || '[]');
    if (!Array.isArray(rows)) return [];
    return rows.flatMap((row) => {
      const name = row && typeof row === 'object' ? (row as Record<string, unknown>).Name : undefined;
      return typeof name === 'string' ? [name] : [];
    });
  } catch {
    return [];
  }
}

/**
 * The compose projects Emberline names (engine.ts): `emberline-<id8>` (a run's or its worktree's),
 * `emberline-<id8>-preview`, `emberline-main-<project id8>` and `emberline-main-<project id8>-preview`.
 * The GC sweep never touches any other.
 */
export function isEmberlineComposeProject(name: string): boolean {
  return /^emberline-(?:[0-9a-f]{8}|main-[0-9a-f]{8})(?:-preview)?$/.test(name);
}

/**
 * Core's own job compose projects: a pull's heal (`emberline-pull-<id8>`) and a release's checks
 * (`emberline-release-<random8>`). The GC sweep leaves them alone (no run owns them); the Git page sweeps
 * the ones a crash or a stop left behind.
 */
export function isCoreJobComposeProject(name: string): boolean {
  return /^emberline-(?:pull|release)-[0-9a-f]{8}$/.test(name);
}

/** Dangling images older than 72 h (daily, from the GC sweep). */
export function imagePruneArgs(): string[] {
  return ['image', 'prune', '-f', '--filter', 'until=72h'];
}

/** Build cache older than 72 h (daily, with the image prune). */
export function builderPruneArgs(): string[] {
  return ['builder', 'prune', '-f', '--filter', 'until=72h'];
}

/**
 * Image of the throwaway container that hands a worktree's files back (pulled once), pinned by its
 * index digest (from `docker buildx imagetools inspect busybox:1.37.0`).
 */
export const RECLAIM_IMAGE =
  'busybox:1.37.0@sha256:bdf57e528e45e4433820e045b29b4597825a1c9e38353532d90a01445013f82e';

/**
 * Hands every file under `dir` back to the runner user so the worktree can be removed. The engine is
 * rootless: its containers' root is the runner's uid, every other container user a sub-uid that the
 * runner cannot delete (a database directory, say). In a throwaway container, root can chown them.
 * No network. `dir` must be absolute and free of `,` (it goes into `--mount`).
 */
export function reclaimArgs(dir: string): string[] {
  if (!dir.startsWith('/') || dir.includes(',')) throw new Error(`not a path the engine can mount: ${dir}`);
  return [
    'run',
    '--rm',
    '--network',
    'none',
    '--mount',
    `type=bind,source=${dir},target=/w`,
    RECLAIM_IMAGE,
    'sh',
    '-c',
    'chown -R 0:0 /w && chmod -R u+rwX /w',
  ];
}
