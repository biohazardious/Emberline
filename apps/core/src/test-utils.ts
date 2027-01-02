import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  CSRF_HEADER,
  type ForgeProvider,
  SESSION_KEY_PROTOCOL_PREFIX,
  type SessionIssued,
  WS_PROTOCOL,
} from '@emberline/protocol';
import type { FastifyInstance, FastifyServerOptions } from 'fastify';
import {
  type CoreConfig,
  DEFAULT_DOCKER_CERT_PATH,
  DEFAULT_PREVIEW_LIMITS,
  DEFAULT_PREVIEW_PORTS,
} from './config.js';
import { previewGateSettings } from './previews/password.js';
import { certificatesPem } from './certificates/service.js';
import { customSdkEnv } from './toolchain/custom-sdks.js';
import { sdkVersionEnv } from './toolchain/sdk-versions.js';
import { type OpenedDb, openDb } from './db/index.js';
import { PostMergeJobs } from './factory/post-merge.js';
import { deriveApiUrl, insertAccount, normalizeServerUrl } from './forge/account-store.js';
import { IssueSyncService } from './forge/issue-sync.js';
import type { FetchLike } from './forge/issues.js';
import { ForgeService } from './forge/service.js';
import { NoticeService } from './notices/service.js';
import { PresenceRegistry } from './notifications/presence.js';
import { confineForProjects } from './project-confine.js';
import { unseparatedAgreed } from './unseparated.js';
import { PtydBridge } from './ptyd-bridge.js';
import { KeepMainPushed } from './repository/keep-pushed.js';
import { RepositoryService } from './repository/service.js';
import { RecoveryService } from './runs/recovery-service.js';
import { RunService } from './runs/service.js';
import { installedSecretsKey } from './secrets/box.js';
import { encryptStoredSecrets } from './secrets/startup.js';
import { Scheduler, type SchedulerOptions } from './scheduler/service.js';
import { buildServer } from './server.js';
import { rmTemp } from './test-rm.js';
import { TicketService, type TicketServiceOptions } from './tickets/service.js';

export interface TestApp {
  app: FastifyInstance;
  config: CoreConfig;
  dir: string;
  db: OpenedDb['db'];
  ptyd: PtydBridge;
  /** The ops bridge, only with `opsSocket` set (not started); without it the runner's stands in, as in the dev stack. */
  ops: PtydBridge | null;
  runs: RunService;
  tickets: TicketService;
  scheduler: Scheduler;
  presence: PresenceRegistry;
  /** The server's notices. */
  notices: NoticeService;
  forge: ForgeService;
  /** The forge's fetch: tests assign `current` to fake the provider (the default is the global fetch). */
  forgeFetch: { current: FetchLike };
  /** The server's label sync and write-back (started with the server). */
  issueSync: IssueSyncService;
  /** The server's post-merge jobs (rebuild main after a merge). */
  postMerge: PostMergeJobs;
  /** The server's recovery suggestions for held runs. */
  recovery: RecoveryService;
  /** The server's project repository actions (status, connect, create, push main). */
  repository: RepositoryService;
  /** The server's Keep main pushed (pushes main after merges when the project opted in). */
  mainPush: KeepMainPushed;
  close(): Promise<void>;
}

/** Makes the test app listen on 127.0.0.1 and points the git gateway at it (the local git plays the runner). */
export async function startGitGateway(t: TestApp): Promise<string> {
  const address = await t.app.listen({ host: '127.0.0.1', port: 0 });
  t.runs.gitGateway.baseUrl = address;
  return address;
}

/** Core wired to an in-memory DB and a ptyd socket path (ptyd itself is optional). */
export async function createTestApp(
  overrides: Partial<CoreConfig> = {},
  schedulerOptions: Partial<SchedulerOptions> = {},
  ticketOptions: Partial<TicketServiceOptions> = {},
  /** Runs on the fresh DB before core starts (what an earlier version left behind). */
  beforeStart?: (db: OpenedDb['db']) => void,
  /** Fastify options for the server (a test logger). */
  fastifyOptions: FastifyServerOptions = {},
): Promise<TestApp> {
  const dir = mkdtempSync(path.join(tmpdir(), 'core-'));
  const config: CoreConfig = {
    host: '127.0.0.1',
    port: 0,
    dataDir: dir,
    ptydSocket: path.join(dir, 'ptyd.sock'),
    // As the dev stack: no ops service, core's commands run in the runner (command-routing.test.ts sets one).
    opsSocket: null,
    // A test ptyd runs as the test's user, never secured; the refusal has its own tests.
    requireSecuredRunner: false,
    workspacesDir: dir,
    workspacesHostDir: undefined,
    secureCookies: false,
    trustProxy: false,
    sessionTtlMs: 60_000,
    logLevel: 'silent',
    hookUrl: 'http://127.0.0.1:0',
    runnerHosts: ['localhost'],
    hookCommand: 'emberline-hook',
    claudeCommand: 'claude',
    suggestModel: 'haiku',
    pickerCancelWaitMs: 5,
    timeZone: 'UTC',
    allowedHosts: [],
    transcriptsDir: path.join(dir, 'transcripts'),
    eventRetentionDays: 0,
    previewPorts: DEFAULT_PREVIEW_PORTS,
    previewLimits: DEFAULT_PREVIEW_LIMITS,
    dockerCertPath: DEFAULT_DOCKER_CERT_PATH,
    ...overrides,
  };
  const opened: OpenedDb = openDb(':memory:');
  beforeStart?.(opened.db);
  // What core's start does with what an older version left: seal it with the installed key.
  encryptStoredSecrets(opened.db.$client, installedSecretsKey());
  const certificates = () => certificatesPem(opened.db);
  const ops = config.opsSocket
    ? new PtydBridge(config.opsSocket, {
        mode: 'ops',
        requireSecured: config.requireSecuredRunner,
        certificates,
      })
    : null;
  const ptyd = new PtydBridge(config.ptydSocket, {
    requireSecured: config.requireSecuredRunner,
    ops,
    confineFor: confineForProjects(
      opened.db,
      config.workspacesDir,
      config.dockerHost ? config.dockerCertPath : null,
    ),
    mayRunUnseparated: () => unseparatedAgreed(opened.db),
    certificates,
    previewGate: () => previewGateSettings(opened.db, config),
    sdkEnv: (cwd) => ({ ...customSdkEnv(opened.db), ...sdkVersionEnv(opened.db, config.workspacesDir, cwd) }),
  });
  const runs = new RunService(opened.db, config, ptyd);
  // No periodic ticks in tests: event-driven kicks plus explicit tick() calls.
  const scheduler = new Scheduler(opened.db, runs, ptyd, config, {
    jitterMinMs: 0,
    jitterMaxMs: 0,
    screenSettleMs: 200,
    ...schedulerOptions,
  });
  // Pipelines run right after a Stop unless a test asks for the settle window.
  const tickets = new TicketService(opened.db, runs, scheduler, { pipelineSettleMs: 0, ...ticketOptions });
  const presence = new PresenceRegistry();
  const notices = new NoticeService(opened.db);
  const forgeFetch: { current: FetchLike } = { current: (url, init) => globalThis.fetch(url, init) };
  const forge = new ForgeService(opened.db, runs, { fetch: (url, init) => forgeFetch.current(url, init) });
  const issueSync = new IssueSyncService(opened.db, tickets, runs, forge);
  const postMerge = new PostMergeJobs(opened.db, runs);
  const recovery = new RecoveryService(opened.db, runs, scheduler, {
    completionReminder: (run) => tickets.completionReminder(run, '\n\n'),
  });
  const repository = new RepositoryService(opened.db, forge.accounts, runs.gitGateway);
  const mainPush = new KeepMainPushed(opened.db, runs, repository);
  const app = await buildServer(
    {
      config,
      db: opened.db,
      ptyd,
      ...(ops ? { opsPtyd: ops } : {}),
      runs,
      tickets,
      scheduler,
      presence,
      notices,
      forge,
      issueSync,
      postMerge,
      recovery,
      repository,
      mainPush,
      assistantFollowMs: { settleMs: 20, graceMs: 0 },
      deploy: { pollMs: 50, limits: { commandSeconds: 5, checkSeconds: 1 } },
    },
    fastifyOptions,
  );
  return {
    app,
    config,
    dir,
    db: opened.db,
    ptyd,
    ops,
    runs,
    tickets,
    scheduler,
    presence,
    notices,
    forge,
    forgeFetch,
    issueSync,
    postMerge,
    recovery,
    repository,
    mainPush,
    async close() {
      await app.close();
      // Background archive passes must not outlive the DB and temp dir they use.
      await runs.outputs.idle();
      tickets.dispose();
      runs.dispose();
      scheduler.dispose();
      ptyd.stop();
      ops?.stop();
      opened.close();
      rmTemp(dir);
    },
  };
}

/** The CSRF header without a session key: public routes (setup, login) and negative tests. */
export const CSRF = { [CSRF_HEADER]: '1' };

const sessionKeys = new Map<string, string>();

/** The cookie header of a setup/login response; remembers its key for authHeaders/wsProtocols. */
export function sessionFrom(res: {
  cookies: { name: string; value: string }[];
  json: () => unknown;
}): string {
  const cookie = res.cookies.map((c) => `${c.name}=${c.value}`).join('; ');
  sessionKeys.set(cookie, (res.json() as SessionIssued).sessionKey);
  return cookie;
}

/** The per-login key of a cookie from `setupAndLogin` or `sessionFrom`. */
export const keyOf = (cookie: string): string => {
  const key = sessionKeys.get(cookie);
  if (!key) throw new Error('sign in through setupAndLogin or sessionFrom first');
  return key;
};

/** Headers of a signed-in mutation: the cookie and its per-login key. */
export const authHeaders = (cookie: string): Record<string, string> => ({
  cookie,
  [CSRF_HEADER]: keyOf(cookie),
});

/** The subprotocols a signed-in WebSocket offers (`ws` client's second argument). */
export const wsProtocols = (cookie: string): string[] => [
  WS_PROTOCOL,
  `${SESSION_KEY_PROTOCOL_PREFIX}${keyOf(cookie)}`,
];

/** Runs first-time setup and returns the session cookie header value. */
export async function setupAndLogin(
  app: FastifyInstance,
  password = 'correct horse battery',
): Promise<string> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/setup',
    headers: CSRF,
    payload: { password },
  });
  if (res.statusCode !== 200) throw new Error(`setup failed: ${res.statusCode} ${res.body}`);
  if (!res.cookies.some((c) => c.name === 'emberline_session')) throw new Error('no session cookie');
  return sessionFrom(res);
}

/** A forge account without a forge call (tests); `apiUrl` defaults to the derived one. */
export function seedForgeAccount(
  db: OpenedDb['db'],
  input: {
    provider: ForgeProvider;
    serverUrl: string;
    token: string;
    username?: string | null;
    apiUrl?: string;
  },
): string {
  const serverUrl = normalizeServerUrl(input.serverUrl);
  if (!serverUrl) throw new Error(`bad server URL ${input.serverUrl}`);
  return insertAccount(db, {
    provider: input.provider,
    serverUrl,
    apiUrl: input.apiUrl ?? deriveApiUrl(input.provider, serverUrl),
    username: input.username ?? null,
    token: input.token,
  }).id;
}
