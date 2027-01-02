/**
 * Core entrypoint. Configuration comes from EMBERLINE_* env vars (see config.ts).
 */
import path from 'node:path';
import { MIN_PASSWORD_LENGTH } from '@emberline/protocol';
import {
  ptydCommandCanceller,
  ptydCommandExecutor,
  setCommandCanceller,
  setCommandExecutor,
} from './command-exec.js';
import { setInitialPassword } from './auth/first-password.js';
import { applyPendingRestore } from './backups/restore.js';
import { previewGateSettings } from './previews/password.js';
import { certificatesPem } from './certificates/service.js';
import { customSdkEnv } from './toolchain/custom-sdks.js';
import { sdkVersionEnv } from './toolchain/sdk-versions.js';
import { loadConfig } from './config.js';
import { DiskReserve, DiskWatch } from './disk.js';
import { DockerEngine } from './docker/engine.js';
import { openDb } from './db/index.js';
import { confineForProjects } from './project-confine.js';
import { PtydBridge } from './ptyd-bridge.js';
import { RunService } from './runs/service.js';
import { exitOnSecretsKeyError, forgetLogLine, startSecrets } from './secrets/startup.js';
import { unseparatedAgreed } from './unseparated.js';
import { Scheduler } from './scheduler/service.js';
import { buildServer } from './server.js';
import { startupWarnings } from './startup-warnings.js';
import { ModelDiscovery } from './models/discovery.js';
import { resetOldAgyKeyRoutes } from './factory/agy-key-routes.js';
import { noticeFableRoutes } from './factory/fable-routes.js';
import { retireGemini } from './factory/retire-gemini.js';
import { NoticeService } from './notices/service.js';
import { TicketService } from './tickets/service.js';
import { runnerToolsDir } from './toolchain/package-manager.js';
import { SdkRequests } from './toolchain/sdk-requests.js';
import { ToolchainService } from './toolchain/service.js';

const config = loadConfig();
// Before the database is opened, which needs room to start on a disk that is full.
const reserve = new DiskReserve(config.dataDir);
await reserve.check();
reserve.start();
const restored = applyPendingRestore(config.dataDir);
const { db, close: closeDb } = openDb(path.join(config.dataDir, 'emberline.db'));
// Before any service reads a secret: a wrong or missing key stops here and nothing is written.
let secrets: ReturnType<typeof startSecrets>;
try {
  secrets = startSecrets(db, { env: process.env, dataDir: config.dataDir });
} catch (error) {
  exitOnSecretsKeyError(error, {
    write: (text) => process.stderr.write(text),
    closeDb,
    exit: (code) => process.exit(code),
  });
  throw error; // unreachable for a key refusal (the process exited); other errors were rethrown above
}
const initialPassword = await setInitialPassword(db, config.initialPassword);
const notices = new NoticeService(db);
// Once secrets open, before any service reads settings: what an older core stored for
// Gemini CLI is rewritten once (and told once in a notice). A failure must not stop the start.
let retireGeminiError: unknown;
try {
  resetOldAgyKeyRoutes(db);
  retireGemini(db, { now: new Date(), notices });
} catch (err) {
  retireGeminiError = err;
}
// Core's own commands (git, the merge's file steps, the Docker CLI) run in the ops container; none
// without it (an old compose file): everything is refused with ops_missing until it answers. The dev
// stack has none (opsSocket null): they run in the runner.
const certificates = () => certificatesPem(db);
const ops = config.opsSocket
  ? new PtydBridge(config.opsSocket, {
      mode: 'ops',
      requireSecured: config.requireSecuredRunner,
      certificates,
    })
  : null;
const ptyd = new PtydBridge(config.ptydSocket, {
  mode: 'runner',
  requireSecured: config.requireSecuredRunner,
  ops,
  confineFor: confineForProjects(db, config.workspacesDir, config.dockerHost ? config.dockerCertPath : null),
  certificates,
  mayRunUnseparated: () => unseparatedAgreed(db),
  previewGate: () => previewGateSettings(db, config),
  sdkEnv: (cwd) => ({ ...customSdkEnv(db), ...sdkVersionEnv(db, config.workspacesDir, cwd) }),
});
// git, builds and tests for workspaces run in the ops and runner containers, never here.
setCommandExecutor(ptydCommandExecutor({ runner: ptyd, ops }));
setCommandCanceller(ptydCommandCanceller({ runner: ptyd, ops }));
// Probed through the ops container (ptyd exec) like any other command; see docker/engine.ts.
let logDocker: (status: DockerEngine['status']) => void = () => undefined;
const docker = new DockerEngine(config.dockerHost, {
  certPath: config.dockerCertPath,
  cwd: config.workspacesDir,
  switchedOff: config.dockerEngineSwitchedOff,
  onChange: (status) => logDocker(status),
});
const runs = new RunService(db, config, ptyd, docker);
const disk = new DiskWatch([config.dataDir, config.workspacesDir, runnerToolsDir()]);
const scheduler = new Scheduler(db, runs, ptyd, config, {
  // Asked only once runs start, when the toolchain below is there.
  installed: (agent) => toolchain.presence(agent).installed,
  disk: () => disk.status(),
});
const tickets = new TicketService(db, runs, scheduler);
const toolchain = new ToolchainService(db, ptyd, config.workspacesDir);
const sdkRequests = new SdkRequests(toolchain, ptyd, config.workspacesDir);
let logDiscovery: (message: string, err?: unknown) => void = () => undefined;
// Reads each CLI's models once the runner first connects, then daily and after an install or update.
const discovery = new ModelDiscovery({
  db,
  ptyd,
  ...(ops ? { ops } : {}),
  toolchain,
  notices,
  log: (message, err) => logDiscovery(message, err),
});

const app = await buildServer(
  {
    config,
    db,
    ptyd,
    ...(ops ? { opsPtyd: ops } : {}),
    runs,
    tickets,
    scheduler,
    notices,
    toolchain,
    discovery,
    restart: () => shutdown(),
    onDiskFull: () => void reserve.check(),
  },
  { logger: { level: config.logLevel } },
);
if (initialPassword === 'set')
  app.log.info('The admin password is that of EMBERLINE_INITIAL_PASSWORD; change it in Settings');
if (initialPassword === 'too_short')
  app.log.error(
    `EMBERLINE_INITIAL_PASSWORD is not used: a password has at least ${MIN_PASSWORD_LENGTH} characters. Choose one in the browser, or set a longer one and restart`,
  );
if (restored) app.log.info('restored the database from a backup');
if (secrets.moved) {
  app.log.info(`secrets: moved the key to ${secrets.file}, out of the data folder`);
  notices.keyMoved();
}
if (secrets.moved === false)
  app.log.warn(`secrets: the key stays in ${secrets.file}: its own folder cannot be written`);
if (secrets.source === 'created') {
  app.log.info(`secrets: created ${secrets.file}; back it up separately from the database`);
}
if (config.dockerEngineSettingInvalid !== undefined) {
  app.log.error(
    `EMBERLINE_DOCKER_ENGINE is "${config.dockerEngineSettingInvalid}". Only 0 (off) or 1 (on) are allowed. Compose starts one engine container per unit on the same volumes; set it to 0 or 1 in .env and run make up.`,
  );
}
if (secrets.encrypted > 0) app.log.info(`secrets: encrypted ${secrets.encrypted} stored secrets`);
if (secrets.cleanedRepoUrls > 0) {
  app.log.info(`secrets: removed credentials from ${secrets.cleanedRepoUrls} stored repository URLs`);
}
if (secrets.plaintextSnapshots.length > 0) {
  app.log.warn(
    `secrets: these snapshots from before this start still hold secrets in plaintext; delete them once you no longer need to roll back: ${secrets.plaintextSnapshots.join(', ')}`,
  );
}
const forgotten = forgetLogLine(secrets.forget);
if (forgotten) app.log[forgotten.level](forgotten.message);
for (const warning of startupWarnings(process.env, config)) {
  if (warning.data) app.log.warn(warning.data, warning.message);
  else app.log.warn(warning.message);
}
if (retireGeminiError !== undefined) {
  app.log.error({ err: retireGeminiError }, 'could not move the stored Gemini CLI settings');
}
logDiscovery = (message, err) => (err ? app.log.warn({ err }, message) : app.log.info(message));
logDocker = (status) => {
  if (status.available)
    app.log.info({ host: config.dockerHost, version: status.version }, 'Docker engine available');
  // A probe before ops (the probe's way to the engine) first answers would only report "the ops
  // service is missing" at every start; the probe on its connection logs the engine's real state.
  else if ((ops ?? ptyd).status === 'connected')
    app.log.warn({ host: config.dockerHost, error: status.error }, 'Docker engine unreachable');
};
// A background task that forgot a .catch must not take down every running agent's control plane.
process.on('unhandledRejection', (reason) => {
  app.log.error({ err: reason }, 'unhandled promise rejection');
});
// Once the runner is back (first connect) and the exits are noted: Review tickets whose pipeline a
// restart cut off get it again, in every project, and factory chains that were on carry on; both need
// the ops container too (their git runs there), so whichever of the two answers last starts them.
let chainsResumed = false;
let reconciled: Promise<unknown> = Promise.resolve();
const resumeChains = () => {
  if (chainsResumed || ptyd.status !== 'connected' || (ops && ops.status !== 'connected')) return;
  chainsResumed = true;
  void reconciled
    .catch(() => undefined)
    .then(() => tickets.resumeChains())
    .catch((err: unknown) => app.log.error({ err }, 'resuming factory chains failed'));
};
ptyd.on('status', (status) => {
  app.log.info({ socket: config.ptydSocket }, `ptyd ${status}`);
  if (status === 'connected') {
    // Frees the slots of sessions lost while core was down, then resumes due pauses and re-arms the rest.
    reconciled = scheduler
      .recover()
      .catch((err: unknown) => app.log.error({ err }, 'scheduler recovery failed'));
    resumeChains();
  }
});
// The engine is probed through ops (the runner in the dev stack): probes start with its first
// connection (then every 60 s), and each reconnect probes at once (a concurrent probe is shared).
const commands = ops ?? ptyd;
commands.on('status', (status) => {
  if (ops) app.log.info({ socket: config.opsSocket }, `ops ptyd ${status}`);
  if (status === 'connected') {
    docker.start();
    void docker.probe();
    if (ops) {
      void scheduler.tick();
      resumeChains();
    }
  }
});
discovery.start();
// After the catalog is published: the routes that ran on Opus while they named Fable, once.
void noticeFableRoutes(db, notices).catch((err: unknown) =>
  app.log.warn({ err }, 'could not list the routes that now run Fable'),
);
ops?.start();
ptyd.start();
runs.startReconciler();
scheduler.start();
sdkRequests.start();

let stopping = false;
function shutdown(): void {
  if (stopping) return;
  stopping = true;
  reserve.stop();
  sdkRequests.stop();
  void app.close().finally(() => {
    tickets.dispose();
    runs.dispose();
    scheduler.dispose();
    docker.stop();
    ptyd.stop();
    ops?.stop();
    closeDb();
    process.exit(0);
  });
}
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, shutdown);

try {
  await app.listen({ host: config.host, port: config.port });
} catch (error) {
  app.log.error(error);
  process.exit(1);
}
