import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import {
  API_VERSION,
  type HealthResponse,
  PR_FEEDBACK_ROUNDS,
  PTYD_MIN_PROTOCOL_VERSION,
  PTYD_PROTOCOL_VERSION,
  type SystemStatus,
  WS_PROTOCOL,
  type PreviewPasswordStatus,
} from '@emberline/protocol';
import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import Fastify, { type FastifyInstance, type FastifyRequest, type FastifyServerOptions } from 'fastify';
import { z } from 'zod';
import { normalizeIp } from './auth/sessions.js';
import { callInside } from './auth/inside.js';
import { PreviewPassword } from './previews/password.js';
import { registerAuth } from './auth/plugin.js';
import { compressAnswers } from './compress.js';
import type { CoreConfig } from './config.js';
import { manualKeep } from './backups/files.js';
import { BackupService } from './backups/service.js';
import { JobHookService, redactJobSecrets } from './cron/job-hook.js';
import { CronService } from './cron/service.js';
import type { Db } from './db/index.js';
import { installErrorHandler, RUNNER_NOT_ANSWERING } from './errors.js';
import { PostMergeJobs } from './factory/post-merge.js';
import { IssueSyncService } from './forge/issue-sync.js';
import { requestUrlForLog } from './git-gateway/gateway.js';
import { PrFeedbackService } from './forge/pr-feedback.js';
import { ForgeService } from './forge/service.js';
import { ModelDiscovery } from './models/discovery.js';
import { Scanners } from './analysis/scanners.js';
import { AnalysisService } from './analysis/service.js';
import { AssistantService } from './assistant/service.js';
import { AwayService } from './away/service.js';
import { NoticeService } from './notices/service.js';
import { PresenceRegistry } from './notifications/presence.js';
import { NotificationService } from './notifications/service.js';
import { registerOpsRoutes } from './ops.js';
import { opsBridgeOf, type PtydBridge, type RunnerStartProblem } from './ptyd-bridge.js';
import { NextMessages } from './runs/next-message.js';
import { Reminders } from './runs/reminders.js';
import { KeepMainPushed } from './repository/keep-pushed.js';
import { RepositoryService } from './repository/service.js';
import { registerBackupRoutes } from './routes/backups.js';
import { registerContainerPreviewRoutes } from './routes/container-preview.js';
import { registerCronRoutes } from './routes/cron.js';
import { registerJobHookRoutes } from './routes/job-hooks.js';
import { registerDockerRoutes } from './routes/docker.js';
import { registerEventRoutes } from './routes/events.js';
import { registerForgeRoutes } from './routes/forge.js';
import { registerForgeAccountRoutes } from './routes/forge-accounts.js';
import { registerCertificateRoutes } from './routes/certificates.js';
import { CertificateService } from './certificates/service.js';
import { registerSearchRoutes } from './routes/search.js';
import { registerSshKeyRoutes } from './routes/ssh-keys.js';
import { sshKeyMissingProjects } from './ssh-keys/remote.js';
import { registerIssueRoutes } from './routes/issues.js';
import { registerModelRoutes } from './routes/models.js';
import { registerTestAccountRoutes } from './routes/test-accounts.js';
import { registerPersonaRoutes } from './routes/personas.js';
import { registerProjectGroupRoutes } from './routes/project-groups.js';
import { registerModelEndpointRoutes } from './routes/model-endpoints.js';
import { registerAssistantRoutes } from './routes/assistant.js';
import { registerAnalysisRoutes } from './routes/analysis.js';
import { registerDeployRoutes } from './routes/deploy.js';
import { registerUploadRoutes } from './routes/uploads.js';
import { UploadService } from './uploads/service.js';
import { registerAwayRoutes } from './routes/away.js';
import { registerNoticeRoutes } from './routes/notices.js';
import { registerNotificationRoutes } from './routes/notifications.js';
import { registerProjectImportRoutes } from './routes/project-import.js';
import { registerProjectArchiveRoutes } from './routes/project-archive.js';
import { registerProjectRoutes } from './routes/projects.js';
import { registerProjectSkillRoutes } from './routes/skills.js';
import { registerTaskTemplateRoutes } from './routes/task-templates.js';
import { registerToolchainRoutes } from './routes/toolchain.js';
import { registerRoadmapRoutes } from './routes/roadmap.js';
import { registerRunAuditRoutes } from './routes/run-audit.js';
import { ReleaseJobs } from './git-page/release.js';
import { GitPageService } from './git-page/service.js';
import { type GitNotify, GitSync } from './git-page/sync.js';
import { registerGitRoutes } from './routes/git.js';
import { registerRepositoryRoutes } from './routes/repository.js';
import { registerWorktreeConfigRoutes } from './routes/worktree-config.js';
import { registerReviewRoutes } from './routes/review.js';
import { registerBuildOutputRoutes } from './routes/build-outputs.js';
import { registerRunRoutes } from './routes/runs.js';
import type { probeEndpoint } from './endpoints/probe.js';
import { registerCostRoutes } from './routes/costs.js';
import { registerSchedulerRoutes } from './routes/scheduler.js';
import { registerTerminalRoutes } from './routes/terminals.js';
import { registerTicketRoutes } from './routes/tickets.js';
import { registerUpdateRoutes } from './routes/updates.js';
import { MergeCheckService } from './review/merge-check.js';
import { ReviewService } from './review/service.js';
import { QuestionService } from './runs/question-service.js';
import { RunBranches } from './tickets/branches.js';
import { RecoveryService } from './runs/recovery-service.js';
import type { RunService } from './runs/service.js';
import type { Scheduler } from './scheduler/service.js';
import { DEFAULT_BODY_LIMIT, installSecurityHeaders } from './security-headers.js';
import { IssueImportService } from './tickets/issue-import.js';
import type { TicketService } from './tickets/service.js';
import { ToolchainService } from './toolchain/service.js';
import { tellHowDeploysEnd } from './deploy/notice.js';
import { type DeployDeps, DeployService } from './deploy/service.js';
import { UpdateService } from './updates/service.js';
import { CostService } from './usage/costs.js';
import { RunLogs } from './usage/run-logs.js';
import { TicketUsageService } from './usage/ticket-usage.js';
import { keepAnswerTokens } from './usage/unsaved-answers.js';
import { StepWatch } from './usage/step-watch.js';
import { registerUnseparated, unseparatedAgreed } from './unseparated.js';
import { TokenLimitService } from './usage/token-limit.js';

/** The release this core is, from its own manifest (`scripts/version.ts` keeps every manifest the same). */
export const VERSION = z
  .object({ version: z.string() })
  .parse(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))).version;

const RESTART_DELAY_MS = 300;

export interface CoreDeps {
  config: CoreConfig;
  db: Db;
  /** The runner's ptyd: agents, terminals, workspace commands. */
  ptyd: PtydBridge;
  /**
   * The ops container's ptyd: core's own commands and the import clone. Omitted: none (the dev stack,
   * `config.opsSocket` null, and tests), and the runner's stands in ({@link opsBridgeOf}).
   */
  opsPtyd?: PtydBridge;
  runs: RunService;
  tickets: TicketService;
  scheduler: Scheduler;
  /** Which clients are looking at which run; a fresh registry when omitted. */
  presence?: PresenceRegistry;
  /** Notices (new models, unread model lists); built from `db` when omitted. */
  notices?: NoticeService;
  /** Installs and updates the CLIs in the runner; built when omitted. */
  toolchain?: ToolchainService;
  /**
   * Reads each provider's models into the catalog. Built when omitted, but then not started (main
   * starts its own): a test server reads no CLI unless asked.
   */
  discovery?: ModelDiscovery;
  /** A save failed for want of room: gives up what is kept for that. */
  onDiskFull?: () => void;
  /** How soon the assistant looks at a request it follows; tests do not wait. */
  assistantFollowMs?: { settleMs: number; graceMs: number };
  /** How soon a deploy looks at the server again; tests do not wait. */
  deploy?: Pick<DeployDeps, 'pollMs' | 'limits'>;
  /** The programs that scan projects; tests bring their own. */
  scanners?: Scanners;
  /** The forge service; built from `db` and `runs` when omitted. */
  forge?: ForgeService;
  /** Issue label sync and write-back; built from the other services when omitted. */
  issueSync?: IssueSyncService;
  /** Background work after merges into main (rebuild main's demo); built from `db` and `runs` when omitted. */
  postMerge?: PostMergeJobs;
  /** Recovery suggestions for held runs; built from `db`, `runs` and `tickets` when omitted. */
  recovery?: RecoveryService;
  /** Project repository actions; built from db and the forge accounts when omitted. */
  repository?: RepositoryService;
  /** Keep main pushed after merges; built when omitted. */
  mainPush?: KeepMainPushed;
  /** Asks a model server from the runner; the tests replace it. */
  probeEndpoint?: typeof probeEndpoint;
  /** Stops core so that its container starts it again, after a restore; nothing when omitted. */
  restart?: () => void;
}

/** Fastify's request serializer, with a git gateway capability or a job's secret in the URL redacted. */
const requestLogSerializer = (req: FastifyRequest) => ({
  method: req.method,
  url: redactJobSecrets(requestUrlForLog(req.url)),
  host: req.host,
  remoteAddress: req.ip,
  remotePort: req.socket?.remotePort,
});

/** The logger options with that serializer (an explicit `logger: false` stays off). */
function withRequestRedaction(logger: FastifyServerOptions['logger']): FastifyServerOptions['logger'] {
  if (!logger) return logger;
  const options = logger === true ? {} : logger;
  return { ...options, serializers: { ...options.serializers, req: requestLogSerializer } };
}

/** `runnerProblem` and what to tell the person about it, for /api/health. */
function runnerProblemFields(problem: RunnerStartProblem | null): Partial<HealthResponse> {
  if (!problem) return {};
  return {
    runnerProblem: problem,
    runnerMessage: RUNNER_NOT_ANSWERING,
  };
}

/**
 * For the banner: the ops service has not answered for longer than a restart takes, or answers but
 * cannot be used (outdated, not secured). Commands are refused at once either way (PtydBridge).
 */
function opsShownMissing(deps: CoreDeps): boolean {
  if (!deps.opsPtyd) return false;
  const ops = deps.opsPtyd;
  return ops.startProblem === 'not_answering' || (ops.status === 'connected' && !ops.available);
}

export async function buildServer(
  deps: CoreDeps,
  fastifyOptions: FastifyServerOptions = {},
): Promise<FastifyInstance> {
  const app = Fastify({
    bodyLimit: DEFAULT_BODY_LIMIT,
    // Demo capability tokens travel as a path parameter.
    routerOptions: { maxParamLength: 512 },
    ...fastifyOptions,
    logger: withRequestRedaction(fastifyOptions.logger),
    trustProxy: deps.config.trustProxy,
  });
  const startedAt = Date.now();
  const presence = deps.presence ?? new PresenceRegistry();
  const notices = deps.notices ?? new NoticeService(deps.db);
  const toolchain = deps.toolchain ?? new ToolchainService(deps.db, deps.ptyd, deps.config.workspacesDir);
  const discovery =
    deps.discovery ??
    new ModelDiscovery({
      db: deps.db,
      ptyd: deps.ptyd,
      ...(deps.opsPtyd ? { ops: deps.opsPtyd } : {}),
      toolchain,
      notices,
      log: (message, err) => app.log.warn({ err }, message),
    });
  deps.runs.setLogger(app.log);
  const notifications = new NotificationService(deps.db, deps.runs, deps.scheduler, {
    presence,
    log: (message, err) => app.log.error({ err }, message),
  });
  // A run on someone's screen counts as seen: when they open it, and when it finishes in front of them.
  const markSeen = (runId: string) => {
    try {
      deps.runs.markSeen(runId);
    } catch {
      // Removed meanwhile, or a client named a run that never existed.
    }
  };
  presence.onWatched = markSeen;
  // The transcripts are at `.claude/projects` in the runner's home.
  const runnerHome = path.resolve(deps.config.transcriptsDir, '../..');
  const runLogs = new RunLogs(runnerHome);
  const ticketUsage = new TicketUsageService(deps.db, deps.runs, runnerHome, {
    logs: runLogs,
    log: (message, err) => app.log.warn({ err }, message),
  });
  const stopAnswerTokens = keepAnswerTokens(deps.db);
  // One reader of the logs for both limits.
  const steps = new StepWatch(runnerHome);
  const tokenLimit = new TokenLimitService(deps.db, deps.runs, ticketUsage, steps, {
    log: (message, err) => app.log.warn({ err }, message),
  });
  const costs = new CostService(deps.db, deps.runs, runnerHome, steps, {
    logs: runLogs,
    timeZone: deps.config.timeZone,
    changed: () => deps.scheduler.wake(),
    tell: (news) => notifications.notifyCosts(news),
    log: (message, err) => app.log.warn({ err }, message),
  });
  const away = new AwayService(deps.db, () => deps.runs.plain());
  deps.runs.on('removed', () => away.runRemoved());
  presence.onActive = () => {
    try {
      away.active();
    } catch (err) {
      app.log.error({ err }, 'noting that a person is here failed');
    }
  };
  deps.runs.on('run', (run) => {
    // After this event reached its other listeners, so that none hears the newer state first.
    if (presence.isWatched(run.id)) queueMicrotask(() => markSeen(run.id));
  });
  const forge = deps.forge ?? new ForgeService(deps.db, deps.runs);
  void forge.accounts.start((message) => app.log.warn(message));
  const cron = new CronService(deps.db, deps.runs, deps.scheduler, deps.config.timeZone, (job) =>
    notifications.notifySchedule(job),
  );
  const backups = new BackupService(deps.db, deps.ptyd, {
    dataDir: deps.config.dataDir,
    workspacesDir: deps.config.workspacesDir,
    timeZone: deps.config.timeZone,
    manualKeep: manualKeep(),
    // Once the answer to the request that asked for it is out.
    restart: () => void setTimeout(() => deps.restart?.(), RESTART_DELAY_MS),
    failed: (message, copy) => notifications.notifyBackupFailed(message, copy),
    log: (message, err) => app.log.error({ err }, message),
  });
  const scanners = deps.scanners ?? new Scanners();
  const updates = new UpdateService(deps.db, {
    version: VERSION,
    scanners,
    released: (release) => notifications.notifyNewVersion(release),
  });
  const issueSync =
    deps.issueSync ??
    new IssueSyncService(deps.db, deps.tickets, deps.runs, forge, {
      log: (message, err) => app.log.warn({ err }, message),
    });
  const postMerge =
    deps.postMerge ??
    new PostMergeJobs(deps.db, deps.runs, {
      log: (message, err) => (err ? app.log.warn({ err }, message) : app.log.info(message)),
    });
  const repository = deps.repository ?? new RepositoryService(deps.db, forge.accounts, deps.runs.gitGateway);
  const notifyGit: GitNotify = (projectId, occurrence, message) =>
    notifications.notifyProject(projectId, occurrence, message);
  const releases = new ReleaseJobs(deps.db, {
    notify: notifyGit,
    repository,
    forge,
    runs: deps.runs,
    workspacesDir: deps.config.workspacesDir,
  });
  const gitPage = new GitPageService(deps.db, repository, {
    notify: notifyGit,
    runs: deps.runs,
    forge,
    tickets: deps.tickets,
    workspacesDir: deps.config.workspacesDir,
    releases,
  });
  const mainPush =
    deps.mainPush ??
    new KeepMainPushed(deps.db, deps.runs, repository, { log: (message) => app.log.warn(message) });
  // A person's review feedback for a fresh attempt starts the ticket like the Board's Start does.
  const review = new ReviewService(deps.db, deps.runs, {
    log: (message, err) => app.log.warn({ err }, message),
    startTicketRun: async ({ ticketId, permissionMode, persona, section, replaceIdleRuns }) => {
      const { run } = await deps.tickets.start(
        ticketId,
        { permissionMode, persona },
        {
          byPerson: true,
          extraPromptSection: section,
          replaceIdleRun: { ids: replaceIdleRuns, reason: 'review_new_run' },
        },
      );
      await tokenLimit.personContinues(run.id);
      return run;
    },
    // Review feedback asks for more work: a run with the completion tool must signal again.
    completionHint: (run) => deps.tickets.completionReminder(run, '\n\n'),
  });
  const prFeedback = new PrFeedbackService(deps.db, deps.runs, forge, {
    log: (message, err) => app.log.warn({ err }, message),
    completionHint: (run) => deps.tickets.completionReminder(run, '\n\n'),
    personContinues: (runId) => tokenLimit.personContinues(runId),
    merged: async (run, number) => {
      // First: what waits for the task starts on what was merged there.
      const pulled = await gitPage.pullMerged(run.projectId);
      if (pulled.here) {
        deps.tickets.mergedOnForge(run.id, number);
        return true;
      }
      if (pulled.why && !deps.runs.hasEvent(run.id, 'pr_merged_not_here')) {
        const message = `Pull request #${number} is merged, but its work is not in the project here yet: ${pulled.why} The task is done, and what waits for it starts, once it is pulled on the Git page.`;
        deps.runs.note(run.id, 'pr_merged_not_here', { number, message });
        notifications.notifyProject(run.projectId, `pr-merged:${run.id}`, {
          event: 'waiting_input',
          title: `Pull request #${number} is merged, but not pulled`,
          body: message,
          path: `/runs/${run.id}`,
        });
      }
      return false;
    },
    notify: (run, number, { reason, message }) =>
      notifications.notifyProject(run.projectId, `pr-feedback:${run.id}:${Date.now()}`, {
        event: 'waiting_input',
        title: `Pull request #${number} needs you`,
        body:
          reason === 'rounds'
            ? `The agent got ${PR_FEEDBACK_ROUNDS} rounds of feedback in a row, and there is more. Emberline stopped sending it.`
            : `The agent's fix could not be pushed: ${message}`,
        path: `/runs/${run.id}?view=changes`,
      }),
  });
  deps.tickets.openPullRequest = (runId) => prFeedback.openFinished(runId);
  const recovery =
    deps.recovery ??
    new RecoveryService(deps.db, deps.runs, deps.scheduler, {
      completionReminder: (run) => deps.tickets.completionReminder(run, '\n\n'),
    });
  const nextMessages = new NextMessages(deps.db, deps.runs, {
    runnerConnected: () => deps.ptyd.status === 'connected',
    personContinues: (runId) => tokenLimit.personContinues(runId),
    finished: (run) => deps.tickets.turnFinished(run),
    log: (message, err) => app.log.warn({ err }, message),
  });
  const reminders = new Reminders(deps.db, deps.runs, (message, err) => app.log.warn({ err }, message));
  const { timelines } = deps.runs;
  const branches = new RunBranches(deps.db, deps.runs, deps.tickets, timelines);
  const questions = new QuestionService(deps.db, deps.runs, recovery, {
    completionReminder: (run) => deps.tickets.completionReminder(run, '\n\n'),
    suggestModel: deps.config.suggestModel,
    cancelWaitMs: () => deps.config.pickerCancelWaitMs,
    claudeCommand: deps.config.claudeCommand,
    runnerConnected: () => deps.ptyd.status === 'connected',
    log: (message, err) => app.log.warn({ err }, message),
  });
  cron.start();
  notifications.start();
  void ticketUsage.start();
  tokenLimit.start();
  costs.start();
  nextMessages.start();
  reminders.start();
  review.start();
  updates.start();
  backups.start();
  issueSync.start();
  prFeedback.start();
  // After a merge into main, a running main container preview is rebuilt on its port.
  postMerge.registerPostMergeStep('refresh main preview', ({ projectId }) =>
    deps.runs.mainPreviews.refresh(projectId),
  );
  postMerge.start();
  mainPush.start();
  // Stored pushes (from before a restart, or kept while the runner was away) run once core listens
  // and the runner is connected, and again on each reconnect.
  let listening = false;
  const ops = opsBridgeOf(deps);
  const runnerReady = () => listening && deps.ptyd.status === 'connected' && ops.status === 'connected';
  const resumeMainPushes = () => {
    if (runnerReady()) mainPush.resumePending();
  };
  // Auto-pull reads origin every 2 minutes once core listens; a tick while the runner is away is skipped.
  const gitSync = new GitSync(deps.db, gitPage, {
    log: (message) => app.log.warn(message),
    ready: runnerReady,
  });
  // What a crash or a stop during a pull's heal or a release's checks left behind (their worktrees
  // and compose projects) goes once, when the runner is first there to take it down.
  let leftoversSwept = false;
  const sweepGitLeftovers = () => {
    if (leftoversSwept || !runnerReady()) return;
    leftoversSwept = true;
    void gitPage
      .sweepLeftovers()
      .catch((err: unknown) => app.log.warn({ err }, "sweeping the Git page's leftover worktrees failed"));
  };
  const onPtydStatus = (status: string) => {
    if (status !== 'connected') return;
    resumeMainPushes();
    sweepGitLeftovers();
  };
  deps.ptyd.on('status', onPtydStatus);
  if (ops !== deps.ptyd) ops.on('status', onPtydStatus);
  app.addHook('onListen', async () => {
    listening = true;
    resumeMainPushes();
    sweepGitLeftovers();
    gitSync.start();
  });
  app.addHook('onClose', async () => {
    deps.ptyd.off('status', onPtydStatus);
    ops.off('status', onPtydStatus);
    // Model discovery first (none of the rest depends on it): its probe terminal is ended before a
    // compose stop's grace can run out and leave it behind.
    await discovery.stop();
    // Then the Git page: once its pulls, heals, drafts and release jobs are stopping, none of them
    // starts a step while the services below shut down (and a merge waiting for a release gives up).
    await gitSync.stop();
    cron.stop();
    notifications.stop();
    tokenLimit.stop();
    costs.stop();
    nextMessages.stop();
    reminders.stop();
    ticketUsage.stop();
    stopAnswerTokens();
    review.stop();
    updates.stop();
    backups.stop();
    await issueSync.stop();
    await prFeedback.stop();
    await postMerge.stop();
    await mainPush.stop();
  });

  installErrorHandler(app, deps.onDiskFull);
  installSecurityHeaders(app, deps.config.previewPorts);
  compressAnswers(app);
  await app.register(cookie);
  // Browsers offer `emberline` plus `emberline.key.<key>` (the per-login key, see auth/plugin.ts);
  // only `emberline` is echoed, so the key never comes back in a response.
  await app.register(websocket, {
    options: {
      maxPayload: 1024 * 1024,
      handleProtocols: (p: Set<string>) => (p.has(WS_PROTOCOL) ? WS_PROTOCOL : false),
    },
  });

  app.get('/api/health', async (): Promise<HealthResponse> => ({
    status: 'ok',
    version: VERSION,
    uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
    ...runnerProblemFields(deps.ptyd.startProblem),
  }));

  const previewPassword = new PreviewPassword({
    db: deps.db,
    config: deps.config,
    ptyd: deps.ptyd,
    stopPreviews: () => deps.runs.stopAllPreviews(),
  });
  app.addHook('onClose', () => previewPassword.close());
  registerAuth(app, { ...deps, onSignedIn: (request) => previewPassword.welcome(request) });
  app.get('/api/preview-password', async (): Promise<PreviewPasswordStatus> => previewPassword.status());
  app.put('/api/preview-password', async (request): Promise<PreviewPasswordStatus> =>
    previewPassword.set(request.body ?? {}),
  );
  registerUnseparated(app, deps.db);
  registerOpsRoutes(app, deps, startedAt);

  /** Only on signed-in requests: anyone can send such a header. */
  const lookAtProxy = (request: FastifyRequest) => {
    if (!request.headers['x-forwarded-for']) return;
    const peer = normalizeIp(request.raw.socket.remoteAddress);
    if (normalizeIp(request.ip) === peer) notices.unknownProxy(peer);
    else notices.proxyKnown();
  };
  app.get(
    '/api/system',
    { onRequest: async (request) => lookAtProxy(request) },
    async (): Promise<SystemStatus> => ({
      version: VERSION,
      apiVersion: API_VERSION,
      ptyd: deps.ptyd.status,
      runnerOutdated:
        deps.ptyd.status === 'connected' && (deps.ptyd.protocolVersion ?? 0) < PTYD_MIN_PROTOCOL_VERSION,
      runnerUpdateAvailable:
        deps.ptyd.status === 'connected' &&
        (deps.ptyd.protocolVersion ?? 0) >= PTYD_MIN_PROTOCOL_VERSION &&
        (deps.ptyd.protocolVersion ?? 0) < PTYD_PROTOCOL_VERSION,
      runnerNotSecured: deps.ptyd.status === 'connected' && deps.ptyd.unsecured,
      runnerCannotConfine: deps.ptyd.cannotConfine,
      runnerUnseparated: deps.ptyd.cannotConfine && unseparatedAgreed(deps.db),
      runnerProblem: deps.ptyd.startProblem,
      opsMissing: opsShownMissing(deps),
      sshKeyMissing: sshKeyMissingProjects(deps.db),
      docker: deps.runs.docker.status,
      disk: await deps.scheduler.disk(),
    }),
  );
  registerProjectRoutes(app, {
    ...deps,
    postMerge,
    gitPage,
    toolchain,
    onDeleted: () => assistant.projectDeleted(),
  });
  registerToolchainRoutes(app, { toolchain });
  registerTaskTemplateRoutes(app, deps.db);
  registerProjectArchiveRoutes(app, deps);
  registerProjectSkillRoutes(app, deps.db);
  registerRoadmapRoutes(app, deps);
  registerRunAuditRoutes(app, deps);
  registerProjectImportRoutes(app, deps);
  registerWorktreeConfigRoutes(app, deps);
  registerContainerPreviewRoutes(app, deps);
  registerTerminalRoutes(app, deps);
  registerRunRoutes(
    app,
    deps.runs,
    deps.scheduler,
    recovery,
    questions,
    timelines,
    tokenLimit,
    branches,
    nextMessages,
    reminders,
    (runId) => deps.tickets.recheck(runId),
  );
  // The runner's git with a forge account (`/api/internal/git/<capability>/…`): core adds the credential.
  deps.runs.gitGateway.register(app);
  registerBuildOutputRoutes(app, deps.db, deps.runs.outputs);
  registerDockerRoutes(app, deps.runs);
  registerReviewRoutes(
    app,
    review,
    new MergeCheckService(deps.db, deps.runs, (run) => deps.tickets.completionReminder(run, '\n\n')),
    tokenLimit,
  );
  registerTicketRoutes(app, deps.db, deps.tickets, ticketUsage, tokenLimit);
  registerSchedulerRoutes(app, deps.scheduler);
  registerCostRoutes(app, deps.db, costs);
  registerNotificationRoutes(app, notifications);
  registerForgeRoutes(app, deps.db, forge, prFeedback);
  registerForgeAccountRoutes(app, forge.accounts, deps.db);
  registerSshKeyRoutes(app, deps.db);
  const certificates = new CertificateService(deps.db, [deps.ptyd, ...(deps.opsPtyd ? [deps.opsPtyd] : [])]);
  certificates.start();
  registerCertificateRoutes(app, certificates);
  registerRepositoryRoutes(app, repository);
  registerGitRoutes(app, gitPage);
  registerIssueRoutes(app, new IssueImportService(deps.db, deps.tickets, forge, issueSync), issueSync);
  const jobHooks = new JobHookService(deps.db, cron, deps.tickets);
  registerCronRoutes(app, deps.db, cron, jobHooks, deps.config.timeZone);
  await app.register(async (scope) => registerJobHookRoutes(scope, jobHooks));
  registerUpdateRoutes(app, updates);
  registerBackupRoutes(app, backups);
  registerNoticeRoutes(app, notices);
  registerAwayRoutes(app, away);
  registerSearchRoutes(app, deps.db);
  registerModelRoutes(app, deps.db, discovery);
  registerModelEndpointRoutes(app, deps.db, {
    hookUrl: deps.config.hookUrl,
    onChange: () => deps.scheduler.wake(),
    ...(deps.probeEndpoint ? { probe: deps.probeEndpoint } : {}),
  });
  registerProjectGroupRoutes(app, { ...deps, onDeleted: () => assistant.groupDeleted() });
  registerTestAccountRoutes(app, deps.db);
  registerPersonaRoutes(app, {
    db: deps.db,
    tickets: deps.tickets,
    scheduler: deps.scheduler,
    installed: (agent) => toolchain.presence(agent).installed,
    cwd: deps.config.workspacesDir,
  });
  const deploy = new DeployService({
    db: deps.db,
    log: (message, err) => app.log.error({ err }, message),
    assertMayStart: () => backups.assertNotRestoring(),
    ...deps.deploy,
  });
  tellHowDeploysEnd(deps.db, deploy, notifyGit);
  // After the step that builds and tests what was merged.
  postMerge.registerPostMergeStep('deploy', ({ projectId }) => deploy.afterMerge(projectId));
  app.addHook('onReady', () => deploy.start());
  app.addHook('onClose', () => deploy.stop());
  const analysis = new AnalysisService({
    db: deps.db,
    tickets: deps.tickets,
    runs: deps.runs,
    forge,
    scanners,
    ptyd: deps.ptyd,
    installed: (agent) => toolchain.presence(agent).installed,
    windows: () => deps.scheduler.state().windows,
    notify: (occurrence, message) => notifications.notifyRequest(occurrence, message),
    assertMayStart: () => backups.assertNotRestoring(),
    timeZone: deps.config.timeZone,
    log: (message, err) => app.log.error({ err }, message),
  });
  app.addHook('onReady', () => analysis.start());
  app.addHook('onClose', () => analysis.close());
  registerAnalysisRoutes(app, analysis);
  const assistant = new AssistantService({
    db: deps.db,
    tickets: deps.tickets,
    runs: deps.runs,
    repository,
    deploy,
    settings: {
      db: deps.db,
      runs: deps.runs,
      scheduler: deps.scheduler,
      tickets: deps.tickets,
      toolchain,
      notifications,
      backups,
      repository,
      gitPage,
      updates,
      costs,
      accounts: forge.accounts,
      deploy,
    },
    call: callInside(app),
    takingOver: (runId) => deps.scheduler.takingOver(runId),
    notify: (occurrence, message) => notifications.notifyRequest(occurrence, message),
    runnerReady: () => deps.ptyd.status === 'connected' && ops.status === 'connected',
    log: (message, err) => app.log.error({ err }, message),
    ...(deps.assistantFollowMs ? { followMs: deps.assistantFollowMs } : {}),
    windows: () => deps.scheduler.state().windows,
    installed: (agent) => toolchain.presence(agent).installed,
    workspacesDir: deps.config.workspacesDir,
    dataDir: deps.config.dataDir,
  });
  registerAssistantRoutes(app, assistant);
  registerDeployRoutes(app, deploy);
  app.addHook('onReady', () => assistant.follow());
  app.addHook('onClose', () => assistant.stop());
  registerUploadRoutes(
    app,
    new UploadService({
      db: deps.db,
      tickets: deps.tickets,
      assistant,
      workspacesDir: deps.config.workspacesDir,
    }),
  );
  registerEventRoutes(app, deps.runs, deps.tickets, deps.scheduler, {
    presence,
    notices,
    away,
    assistant,
    deploy,
    analysis,
  });

  const { webDir } = deps.config;
  if (webDir && existsSync(webDir)) {
    await app.register(fastifyStatic, {
      root: webDir,
      wildcard: false,
      // The build puts a .br and a .gz beside each file.
      preCompressed: true,
      cacheControl: false,
      setHeaders: (reply, file) => {
        // A built file's name changes with its content; everything else is asked for anew.
        const built = file.startsWith(path.join(webDir, 'assets') + path.sep);
        reply.header('cache-control', built ? 'public, max-age=31536000, immutable' : 'no-cache');
      },
    });
    // SPA fallback: unknown non-API GETs get index.html so client-side routes work on reload.
    app.setNotFoundHandler((request, reply) => {
      const page = request.method === 'GET' && !/^\/(?:api|assets)\//.test(request.url);
      if (page) return reply.sendFile('index.html');
      return reply.code(404).send({ error: 'not_found', message: 'route not found' });
    });
  } else {
    app.setNotFoundHandler((_request, reply) =>
      reply.code(404).send({ error: 'not_found', message: 'route not found' }),
    );
  }

  return app;
}
