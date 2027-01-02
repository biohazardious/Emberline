import { isIP } from 'node:net';
import { hostname } from 'node:os';
import path from 'node:path';
import { type ComposePreviewLimits, PREVIEW_MEMORY_MB_RANGE } from '@emberline/protocol';
import { cidrParts, parseCidrList } from './auth/cidr.js';
import { engineHostName } from './docker/compose.js';

export interface CoreConfig {
  host: string;
  port: number;
  /** SQLite database and other persistent state. */
  dataDir: string;
  /** Built web UI, served by core when set (production image). */
  webDir?: string;
  /** The runner's ptyd (EMBERLINE_PTYD_SOCKET; the core image sets it). */
  ptydSocket: string;
  /**
   * The ops container's ptyd, where core's own commands run (EMBERLINE_OPS_SOCKET, default
   * `/run/emberline-ops/ptyd.sock`). Null only with `EMBERLINE_ALLOW_UNSECURED_RUNNER=1` and the
   * variable set empty: the dev stack, which has no ops service; core's commands then run in the runner.
   */
  opsSocket: string | null;
  /**
   * Start nothing in a ptyd whose `hello` does not say it is secured (see PtydBridge). Off only with
   * `EMBERLINE_ALLOW_UNSECURED_RUNNER=1`, for the dev stack, whose ptyd runs as the agents' user.
   */
  requireSecuredRunner: boolean;
  /** Shared with the runner container at the same path. */
  workspacesDir: string;
  /** Absolute host path of the workspaces volume, when known; only used to show host paths. */
  workspacesHostDir: string | undefined;
  /** Set the `Secure` cookie flag; enable when served over HTTPS. */
  secureCookies: boolean;
  /** Honour X-Forwarded-* headers from a reverse proxy. */
  trustProxy: TrustProxy;
  /** `EMBERLINE_SETUP_FROM_ANYWHERE`: the first password may be set from outside the home network too. */
  setupFromAnywhere?: boolean;
  /** `EMBERLINE_INITIAL_PASSWORD`: the admin password until the person changes it in Emberline. */
  initialPassword?: string;
  sessionTtlMs: number;
  /**
   * A session is valid only from the client address that signed in (`request.ip`, which follows
   * `trustProxy`). Default true; `EMBERLINE_SESSION_BIND_IP=false` turns it off.
   */
  sessionBindIp?: boolean;
  /** Shown beside the logo; it also gives the session cookie a name of its own (EMBERLINE_INSTANCE_NAME). */
  instanceName?: string;
  /** Short id of the container core runs in, for the sign-in page's reset command; unset elsewhere. */
  containerId?: string;
  /**
   * Host names of Emberline's own containers (compose services `runner`, `ops`, `docker`): a session
   * cookie that arrives from their addresses is refused. `EMBERLINE_CONTAINER_HOSTS`, comma list.
   */
  containerHosts?: string[];
  /**
   * Compose service names whose addresses may use the git gateway: where core's git runs, the `ops`
   * service (the dev stack sets its runner). EMBERLINE_RUNNER_HOSTS, comma list.
   */
  runnerHosts?: string[];
  /** EMBERLINE_CONTAINER_NETWORKS: extra CIDR ranges container trust accepts (auth/cidr.ts); invalid entries dropped. */
  containerNetworks?: string[];
  /** EMBERLINE_TRUST_CONTAINER_DNS=true: those names' addresses count whatever network they are on (Kubernetes). */
  trustContainerDns?: boolean;
  logLevel: string;
  /** Core base URL as reachable from the runner (hooks post here). */
  hookUrl: string;
  /** Base URL the runner reaches core at for the git gateway; EMBERLINE_GIT_GATEWAY_URL, default the hook URL. */
  gitGatewayUrl?: string;
  /** `emberline-hook` executable inside the runner. */
  hookCommand: string;
  /** Claude Code executable inside the runner. */
  claudeCommand: string;
  /** --model for Suggest an answer (EMBERLINE_SUGGEST_MODEL). */
  suggestModel: string;
  /** How long a cancelled AskUserQuestion picker gets to close before a typed answer follows. */
  pickerCancelWaitMs: number;
  /** IANA zone for limit reset times printed without one (should match the runner's TZ). */
  timeZone: string;
  /**
   * Extra host names core answers to besides IP literals, `localhost` and the hook URL's host,
   * normalised by `normalizeHostName` (lower case, no port, no trailing dot); `*` disables the
   * Host check.
   */
  allowedHosts: string[];
  /** Claude Code transcripts (runner home, mounted read-only); only paths under it are read. */
  transcriptsDir: string;
  /**
   * Days a `done` run keeps its full event log (EMBERLINE_EVENT_RETENTION_DAYS, default 90); older
   * ones are compacted by runs/event-retention.ts. 0 keeps every event.
   */
  eventRetentionDays: number;
  /**
   * The isolated Docker engine (compose service `docker`, `tcp://docker:2376`, mutual TLS) that runs
   * and worktree.yml commands get as `DOCKER_HOST` while it answers. Unset: no Docker, also when
   * `EMBERLINE_DOCKER_ENGINE=0` (the compose files default the host; core alone stays off without one).
   */
  dockerHost?: string;
  /**
   * `EMBERLINE_DOCKER_ENGINE=0`: the user switched the engine off. Without it, a missing host means
   * no engine is configured (a compose file older than 0.3.5, or dev); the texts tell the two apart.
   */
  dockerEngineSwitchedOff?: boolean;
  /** `EMBERLINE_DOCKER_ENGINE` is set to something other than 0 or 1 (the value); core logs it at start. */
  dockerEngineSettingInvalid?: string;
  /**
   * Directory in the runner with the engine's client certificate (`ca.pem`, `cert.pem`, `key.pem`),
   * mounted read-only from the engine's `docker-client-certs` volume; sent as `DOCKER_CERT_PATH`.
   */
  dockerCertPath: string;
  /**
   * Host ports published for previews (compose.yaml): the runner's for command previews, the
   * `docker` service's for compose previews. Disjoint, so the two never claim the same port.
   */
  previewPorts: { runner: PortRange; docker: PortRange };
  /**
   * Caps on every container of a compose preview stack (`EMBERLINE_PREVIEW_CPUS`,
   * `EMBERLINE_PREVIEW_MEMORY_MB`), injected by the override whatever the project's file sets, and the
   * most the approved worktree.yml may give one service (`EMBERLINE_PREVIEW_MEMORY_MAX_MB`).
   */
  previewLimits: ComposePreviewLimits;
}

/** Inclusive TCP port range. */
export interface PortRange {
  first: number;
  last: number;
}

export const DEFAULT_DOCKER_CERT_PATH = '/run/emberline-docker-certs';

export const DEFAULT_PREVIEW_PORTS: CoreConfig['previewPorts'] = {
  runner: { first: 4300, last: 4324 },
  docker: { first: 4325, last: 4349 },
};

export const DEFAULT_PREVIEW_LIMITS: ComposePreviewLimits = { cpus: 1, memoryMb: 1024, memoryMaxMb: 4096 };
const PREVIEW_CPUS_RANGE = { min: 0.1, max: 64 };

/** A decimal in `range`, else null (blank, junk or out of range). */
function parseBounded(raw: string | undefined, range: { min: number; max: number }, integer: boolean) {
  const text = (raw ?? '').trim();
  if (!/^\d+(?:\.\d+)?$/.test(text)) return null;
  const value = Number(text);
  if (integer && !Number.isInteger(value)) return null;
  return value >= range.min && value <= range.max ? value : null;
}

/**
 * `EMBERLINE_PREVIEW_CPUS` (0.1-64), `EMBERLINE_PREVIEW_MEMORY_MB` and `EMBERLINE_PREVIEW_MEMORY_MAX_MB`
 * (64-262144); each falls back to its default. The maximum is never below what every service gets.
 */
export function parsePreviewLimits(env: NodeJS.ProcessEnv): ComposePreviewLimits {
  const memoryMb =
    parseBounded(env.EMBERLINE_PREVIEW_MEMORY_MB, PREVIEW_MEMORY_MB_RANGE, true) ??
    DEFAULT_PREVIEW_LIMITS.memoryMb;
  return {
    cpus: parseBounded(env.EMBERLINE_PREVIEW_CPUS, PREVIEW_CPUS_RANGE, false) ?? DEFAULT_PREVIEW_LIMITS.cpus,
    memoryMb,
    memoryMaxMb: Math.max(
      memoryMb,
      parseBounded(env.EMBERLINE_PREVIEW_MEMORY_MAX_MB, PREVIEW_MEMORY_MB_RANGE, true) ??
        DEFAULT_PREVIEW_LIMITS.memoryMaxMb,
    ),
  };
}

/** Preview limit variables that are set but unusable; core logs them and uses the default. */
export function invalidPreviewLimitVars(env: NodeJS.ProcessEnv): string[] {
  const checks = [
    ['EMBERLINE_PREVIEW_CPUS', PREVIEW_CPUS_RANGE, false],
    ['EMBERLINE_PREVIEW_MEMORY_MB', PREVIEW_MEMORY_MB_RANGE, true],
    ['EMBERLINE_PREVIEW_MEMORY_MAX_MB', PREVIEW_MEMORY_MB_RANGE, true],
  ] as const;
  return checks
    .filter(
      ([name, range, integer]) =>
        (env[name] ?? '').trim() !== '' && parseBounded(env[name], range, integer) === null,
    )
    .map(([name]) => name);
}

/** `4300-4324` or a single port `4300` (1-65535, first <= last); null otherwise. */
export function parsePortRange(raw: string): PortRange | null {
  const match = /^\s*(\d{1,5})\s*(?:-\s*(\d{1,5})\s*)?$/.exec(raw);
  if (!match) return null;
  const first = Number(match[1]);
  const last = Number(match[2] ?? match[1]);
  if (first < 1 || last > 65_535 || first > last) return null;
  return { first, last };
}

function parsableHost(host: string): boolean {
  try {
    return new URL(host.replace(/^tcp:/i, 'http:')).hostname !== '';
  } catch {
    return false;
  }
}

export const DEFAULT_EVENT_RETENTION_DAYS = 90;

/** A whole number of days ≥ 0; anything else (unset, negative, fractional, text) is the default. */
export function parseRetentionDays(raw: string | undefined): number {
  const value = raw?.trim() ?? '';
  return /^\d{1,5}$/.test(value) ? Number(value) : DEFAULT_EVENT_RETENTION_DAYS;
}

/**
 * The time zone to count days and read usage resets in. A name that is not known (TZ=UTC+3) would fail
 * every date in it, so the offset the containers' clocks run at takes its place.
 */
export function parseTimeZone(raw: string | undefined): { zone: string; ignored: string | null } {
  const name = raw?.trim() || 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: name });
    return { zone: name, ignored: null };
  } catch {
    const minutes = -new Date().getTimezoneOffset();
    const two = (n: number) => String(n).padStart(2, '0');
    const size = Math.abs(minutes);
    const zone = `${minutes < 0 ? '-' : '+'}${two(Math.floor(size / 60))}:${two(size % 60)}`;
    return { zone, ignored: name };
  }
}

/** Docker names a container's host after its short id, unless the compose file or Kubernetes sets a name. */
export function containerIdOf(host: string): string | undefined {
  return /^[0-9a-f]{12}$/.test(host) ? host : undefined;
}

/**
 * The addresses and CIDR ranges of the proxies that are believed. No number of proxies: Fastify trusts
 * none then, as it cannot tell who connects. `true`, which earlier versions took, names none: whoever
 * reached core past the proxy could then make up an address, and with it get around the limit on
 * password guesses (startup-warnings.ts says what to set instead).
 */
export type TrustProxy = false | string[];

export function parseTrustProxy(value: string | undefined): TrustProxy {
  const text = value?.trim().toLowerCase() ?? '';
  if (text === '' || text === 'false' || text === 'true') return false;
  const list = text
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);
  const wrong = list.filter((x) => isIP(x) === 0 && cidrParts(x) === null);
  if (wrong.length > 0) {
    throw new Error(
      `EMBERLINE_TRUST_PROXY: "${wrong.join(', ')}" is no address or CIDR range. Use false, or a comma-separated list of your proxies' addresses.`,
    );
  }
  return list;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): CoreConfig {
  const port = Number(env.EMBERLINE_PORT ?? 7420);
  const engineSetting = env.EMBERLINE_DOCKER_ENGINE?.trim() ?? '';
  const engineOff = engineSetting === '0';
  const host = env.EMBERLINE_DOCKER_HOST?.trim() || undefined;
  // The bundled engine's address: switching the bundled engine off must not switch off an engine of your own.
  // An unparsable host is not the bundled engine (engineHostName would fall back to 'docker' for it).
  const bundled = host !== undefined && parsableHost(host) && engineHostName(host) === 'docker';
  return {
    host: env.EMBERLINE_HOST ?? '127.0.0.1',
    port,
    dataDir: env.EMBERLINE_DATA_DIR ?? path.resolve('data'),
    webDir: env.EMBERLINE_WEB_DIR || undefined,
    ptydSocket: env.EMBERLINE_PTYD_SOCKET ?? '/run/emberline/ptyd/ptyd.sock',
    opsSocket:
      env.EMBERLINE_OPS_SOCKET?.trim() === '' && env.EMBERLINE_ALLOW_UNSECURED_RUNNER === '1'
        ? null
        : env.EMBERLINE_OPS_SOCKET?.trim() || '/run/emberline-ops/ptyd.sock',
    requireSecuredRunner: env.EMBERLINE_ALLOW_UNSECURED_RUNNER !== '1',
    workspacesDir: env.EMBERLINE_WORKSPACES_DIR ?? '/workspaces',
    workspacesHostDir: env.EMBERLINE_WORKSPACES_HOST_DIR?.startsWith('/')
      ? env.EMBERLINE_WORKSPACES_HOST_DIR
      : undefined,
    secureCookies: env.EMBERLINE_SECURE_COOKIES === 'true',
    trustProxy: parseTrustProxy(env.EMBERLINE_TRUST_PROXY),
    setupFromAnywhere: env.EMBERLINE_SETUP_FROM_ANYWHERE?.trim().toLowerCase() === 'true',
    initialPassword: env.EMBERLINE_INITIAL_PASSWORD || undefined,
    sessionTtlMs: Number(env.EMBERLINE_SESSION_TTL_DAYS ?? 30) * 86_400_000,
    sessionBindIp: env.EMBERLINE_SESSION_BIND_IP?.trim().toLowerCase() !== 'false',
    instanceName: env.EMBERLINE_INSTANCE_NAME?.trim().slice(0, 20).trim() || undefined,
    containerId: containerIdOf(hostname()),
    containerHosts: (env.EMBERLINE_CONTAINER_HOSTS ?? 'runner,ops,docker')
      .split(',')
      .map((h) => h.trim())
      .filter(Boolean),
    runnerHosts: (env.EMBERLINE_RUNNER_HOSTS ?? 'ops')
      .split(',')
      .map((h) => h.trim())
      .filter(Boolean),
    containerNetworks: parseCidrList(env.EMBERLINE_CONTAINER_NETWORKS ?? '').valid,
    trustContainerDns: env.EMBERLINE_TRUST_CONTAINER_DNS === 'true',
    logLevel: env.EMBERLINE_LOG_LEVEL ?? 'info',
    hookUrl: env.EMBERLINE_HOOK_URL ?? `http://127.0.0.1:${port}`,
    gitGatewayUrl: env.EMBERLINE_GIT_GATEWAY_URL?.trim() || undefined,
    hookCommand: env.EMBERLINE_HOOK_COMMAND ?? 'emberline-hook',
    claudeCommand: env.EMBERLINE_CLAUDE_COMMAND ?? 'claude',
    suggestModel: env.EMBERLINE_SUGGEST_MODEL?.trim() || 'haiku',
    // Verified live: 1.5 s after Esc the picker has closed and a typed prompt arrives as a message.
    pickerCancelWaitMs: 1_500,
    timeZone: parseTimeZone(env.EMBERLINE_TIMEZONE || env.TZ).zone,
    allowedHosts: parseAllowedHosts(env.EMBERLINE_ALLOWED_HOSTS ?? '').hosts,
    transcriptsDir: env.EMBERLINE_TRANSCRIPTS_DIR ?? '/home/node/.claude/projects',
    eventRetentionDays: parseRetentionDays(env.EMBERLINE_EVENT_RETENTION_DAYS),
    dockerHost: engineOff && bundled ? undefined : host,
    dockerEngineSwitchedOff: engineOff && (host === undefined || bundled),
    dockerEngineSettingInvalid: ['', '0', '1'].includes(engineSetting) ? undefined : engineSetting,
    dockerCertPath: env.EMBERLINE_DOCKER_CERT_PATH?.trim() || DEFAULT_DOCKER_CERT_PATH,
    previewPorts: {
      runner: parsePortRange(env.EMBERLINE_PREVIEW_PORTS_RUNNER ?? '') ?? DEFAULT_PREVIEW_PORTS.runner,
      docker: parsePortRange(env.EMBERLINE_PREVIEW_PORTS_DOCKER ?? '') ?? DEFAULT_PREVIEW_PORTS.docker,
    },
    previewLimits: parsePreviewLimits(env),
  };
}

/** Whether the runner's and the docker service's preview ranges share a port (compose cannot publish both). */
export function previewPortRangesOverlap({ runner, docker }: CoreConfig['previewPorts']): boolean {
  return runner.first <= docker.last && docker.first <= runner.last;
}

/** Preview port variables that are set but not a port range; core logs them and uses the default. */
export function invalidPreviewPortVars(env: NodeJS.ProcessEnv): string[] {
  return (['EMBERLINE_PREVIEW_PORTS_RUNNER', 'EMBERLINE_PREVIEW_PORTS_DOCKER'] as const).filter(
    (name) => (env[name] ?? '').trim() !== '' && parsePortRange(env[name]!) === null,
  );
}

const HOST_LABEL = '[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?';
const HOST_NAME = new RegExp(`^${HOST_LABEL}(?:\\.${HOST_LABEL})*$`);

/**
 * `EMBERLINE_ALLOWED_HOSTS` (comma list) as host names. An entry pasted as a URL
 * (`https://name:8443/path`) is reduced to its host name; one that still is not a host name, an IP
 * address or `*` lands in `ignored`, which core logs as a warning at startup.
 */
export function parseAllowedHosts(raw: string): { hosts: string[]; ignored: string[] } {
  const hosts: string[] = [];
  const ignored: string[] = [];
  for (const entry of raw.split(',')) {
    const trimmed = entry.trim();
    if (!trimmed) continue;
    const authority = trimmed
      .replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')
      .replace(/[/?#].*$/, '')
      .replace(/^.*@/, '');
    const name = normalizeHostName(authority);
    if (name === '*' || isIP(name) || HOST_NAME.test(name)) hosts.push(name);
    else ignored.push(trimmed);
  }
  return { hosts, ignored };
}

/** Lower-case host name of a Host header value or list entry: no port, no IPv6 brackets, no trailing dot. */
export function normalizeHostName(host: string): string {
  let name = host.trim().toLowerCase();
  if (name.startsWith('[')) {
    const end = name.indexOf(']');
    return end === -1 ? name : name.slice(1, end);
  }
  if (name.indexOf(':') === name.lastIndexOf(':')) name = name.replace(/:\d*$/, '');
  return name.replace(/\.$/, '');
}
