/**
 * The container preview of a project's main workspace: the approved worktree.yml's compose preview
 * service, started from main in its own compose project (`emberline-main-<p8>-preview`, apart from
 * Build & Verify's `emberline-main-<p8>`). Its state lives in project settings `mainPreview`; the
 * engine is the truth for whether it runs, so a core restart reads what the engine has. RunService
 * owns it and shares its preview port allocator, so run and main previews never take the same port.
 *
 * A project linked to another one of its group can also have a command preview (main-command.ts), and
 * its preview can run for others (linked-previews.ts): `usedBy` names them, and one that was started
 * only for them stops with the last of them. So can a project whose app has no pages to show without a
 * server, such as an API, and any other one when a person asks for the app itself (`app`).
 */
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import {
  DOCKER_ENGINE_NOT_ANSWERED_TEXT,
  DOCKER_ENGINE_UNREACHABLE_HINT,
  type DockerEngineStatus,
  dockerEngineOffText,
  isComposeService,
  type MainPreviewStatus,
  type PreviewUse,
  type StartMainPreviewBody,
  type WorktreeComposeService,
  withHint,
  NO_APP,
  PreviewPageBody,
} from '@emberline/protocol';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { cancelCommand } from '../command-exec.js';
import type { CoreConfig } from '../config.js';
import type { Db } from '../db/index.js';
import { readProjectSettings, writeProjectSettings } from '../db/project-settings.js';
import { projects, projectSettings } from '../db/schema.js';
import { engineHostName } from '../docker/compose.js';
import {
  CLEANUP_DOWN,
  type ComposePreviewOutcome,
  type ComposePreviewTiming,
  composeDown,
  composeProjectGone,
  composeServiceReport,
  composeServiceStatus,
  runComposePreview,
  settlesWithin,
} from '../docker/compose-preview.js';
import { composeValuesEnv } from '../docker/compose-values.js';
import { type DockerEngine, mainPreviewComposeProjectName } from '../docker/engine.js';
import { conflict, HttpError, notFound } from '../errors.js';
import { KeyedMutex } from '../keyed-mutex.js';
import { realGit } from '../repository/git.js';
import type { PtydBridge } from '../ptyd-bridge.js';
import { approvedPreviewService, loadApprovedWorktreeConfig } from '../worktree-config/load.js';
import { appPort, assertPreviewsGuarded } from '../previews/password.js';
import { runnerPreviewUrl } from './browser-url.js';
import { closeTerminal, outputTail, runMainCommand, terminalRuns } from './main-command.js';
import { type AppStart, detectAppStart } from './app-start.js';
import type { PreviewFramingCache } from './preview-framing.js';
import { previewUrl } from './preview-url.js';

/** The project settings key of the main preview's state. */
export const MAIN_PREVIEW_KEY = 'mainPreview';

/** The project settings key of the address in the app that its previews open. */
const PREVIEW_PAGE_KEY = 'previewPage';

/** The address a person chose, for the previews of main and of tasks. */
export function chosenPage(db: Db, projectId: string): string | undefined {
  const page = PreviewPageBody.shape.path.safeParse(readProjectSettings(db, projectId)[PREVIEW_PAGE_KEY]);
  return page.success ? page.data : undefined;
}

const MainPreviewState = z.object({
  /** Absent: compose. */
  kind: z.enum(['compose', 'command']).optional(),
  /** `starting` and `running` hold the port; `failed` and `stopped` do not. */
  status: z.enum(['starting', 'running', 'failed', 'stopped']),
  port: z.number().int().nullable(),
  startedAt: z.string().nullable(),
  error: z.string().optional(),
  /** The end of the build or container output of a failed start or refresh (untrusted). */
  logs: z.string().nullable().optional(),
  /** What it was started with (the approval may change later). */
  file: z.string().optional(),
  service: z.string().optional(),
  containerPort: z.number().int().optional(),
  refreshedAt: z.string().optional(),
  /** The commit of main it was built from; absent when it started before Emberline kept that. */
  commit: z.string().optional(),
  command: z.string().optional(),
  terminalId: z.string().optional(),
  /** The addresses of the projects it uses, as it was started with. */
  urls: z.record(z.string(), z.string()).optional(),
  /** The previews it runs for: `run:<id>` or `main:<project id>`. */
  usedBy: z.array(z.string()).optional(),
  /** Started for those only, by no person. */
  linked: z.boolean().optional(),
  /** A person asked for the app itself, where main shows its static build otherwise. */
  app: z.boolean().optional(),
});
type MainPreviewState = z.infer<typeof MainPreviewState>;

/** A start core did not see end (it restarted meanwhile) whose service never came up. */
const RESTARTED = 'Emberline restarted before the preview was ready; start it again';

/** A stored `running` whose compose project has no container left (an engine reset, or removed outside Emberline). */
const VANISHED =
  "the preview's containers are gone (the Docker engine was reset or they were removed); start it again";

const ANOTHER_WAY = 'this project is now previewed in another way; start it again';
const CHANGED = `the refresh after a merge failed: ${ANOTHER_WAY}`;

/** Why main has no container preview service; the start's 409 says the same. */
const NO_COMPOSE_SERVICE =
  'the approved worktree.yml has no compose preview service, so main has no container preview';

/**
 * The 409 of a compose preview without the engine (run previews say the same): why it is off
 * (switched off, or not configured), not answered yet, or unreachable with the turn-off hint.
 */
export function composeEngineOffMessage(serviceName: string, engine: DockerEngineStatus): string {
  const base = `the preview service "${serviceName}" runs in Docker`;
  if (!engine.enabled) return `${base}. ${dockerEngineOffText(engine)}`;
  if (!engine.checked) return `${base}. ${DOCKER_ENGINE_NOT_ANSWERED_TEXT}`;
  return withHint(
    `${base}, but the Docker engine is not reachable${engine.error ? `: ${engine.error}` : ''}`,
    DOCKER_ENGINE_UNREACHABLE_HINT,
  );
}

/** How a compose preview shows where the command box is: what Emberline runs for it. */
export function composePreviewLabel(service: WorktreeComposeService): string {
  return `docker compose up ${service.compose.service} (${service.compose.file}, port ${service.compose.port})`;
}

function missingComposeFile(file: string): string {
  return `${file} is not in main yet: merge the work that adds it, then start the preview`;
}

/** What main's preview runs. */
type Target =
  | { kind: 'compose'; service: WorktreeComposeService }
  /** `app`: what it needs first; null for a command of the approved worktree.yml. */
  | { kind: 'command'; command: string; app: AppStart | null };

/** The other projects of the group a preview needs (linked-previews.ts). */
export interface PreviewLinks {
  /** Whether the project uses another one, or is used by one. */
  linked: (projectId: string) => boolean;
  /** Whether a start has other projects to bring up first. */
  needsOthers: (projectId: string) => boolean;
  bring: (
    projectId: string,
    holder: string,
    kind: 'compose' | 'command',
    cancelled: () => boolean,
    fresh?: boolean,
  ) => Promise<BringOutcome>;
  uses: (projectId: string, holder: string, requestHost?: string) => Promise<PreviewUse[]>;
  /** Those of the addresses it was started with that the project may still have. */
  stillAllowed: (projectId: string, urls: Record<string, string>) => Record<string, string>;
  holderNames: (holders: readonly string[]) => string[];
  /** `holder` starts without the projects it used before, except `keep`. */
  drop: (holder: string, keep?: readonly string[]) => Promise<void>;
  /** Stops what no preview needs any more, in the background. */
  release: () => Promise<void>;
}
export type BringOutcome =
  { ok: true; urls: Record<string, string> } | { ok: false; error: string; logs: string | null };

export interface MainPreviewDeps {
  db: Db;
  config: Pick<CoreConfig, 'dockerHost' | 'previewLimits' | 'workspacesDir'>;
  docker: DockerEngine;
  ptyd: PtydBridge;
  links: () => PreviewLinks;
  /** The engine's variables for main (RunService.dockerEnvForMain). */
  envForMain: (projectId: string) => Promise<Record<string, string>>;
  /** Runs `fn` under the preview port lock (allocation and its record happen together). */
  withPorts: <T>(fn: () => Promise<T>) => Promise<T>;
  /**
   * A free port of the kind's range for this project's main preview, never one in `exclude`:
   * `prefer` when it is free. Under {@link withPorts}.
   */
  allocatePort: (
    projectId: string,
    kind: 'compose' | 'command',
    exclude: ReadonlySet<number>,
    prefer?: number | null,
  ) => Promise<number>;
  timing: () => ComposePreviewTiming;
  /** One framing probe per start of a preview. */
  framing: PreviewFramingCache;
  log?: () => { warn: (obj: object, msg: string) => void } | undefined;
}

/** A start or refresh running `up` and the readiness checks in the background. */
interface Job {
  execId: string;
  cancelled: boolean;
  /** A stop stopped waiting for it: when it settles, its project is taken down once more. */
  abandoned: boolean;
  generation: number;
  done: Promise<void>;
  /** Still bringing up the projects it uses. */
  linking: boolean;
}

/** How what runs compares to main as it is now. */
export type AppAge = 'newest' | 'older' | 'rebuilding' | 'unknown';

const headOf = (mainPath: string): Promise<string | undefined> =>
  realGit(['rev-parse', '--verify', 'HEAD^{commit}'], mainPath).then(
    (r) => r.stdout.trim() || undefined,
    () => undefined,
  );

type DownResult = Awaited<ReturnType<typeof composeDown>>;

export class MainPreviews {
  /** One start, stop or refresh per project at a time. */
  private readonly lock = new KeyedMutex();
  private readonly jobs = new Map<string, Job>();
  private readonly generations = new Map<string, number>();
  /** Projects being deleted: a start abandoned meanwhile is taken down with its volumes when it settles. */
  private readonly deleting = new Set<string>();

  constructor(private readonly deps: MainPreviewDeps) {}

  /** @internal Runs `fn` under the project's lock, as a start, stop or refresh does; for tests. */
  underLock<T>(projectId: string, fn: () => Promise<T>): Promise<T> {
    return this.lock.run(projectId, fn);
  }

  /**
   * The status as the engine reports it. A start that core did not see end (it restarted) is
   * reconciled first, and a `running` whose containers vanished is released, both under the
   * project's lock (`held`: the caller holds it already); nothing else changes the stored state.
   */
  async status(
    projectId: string,
    requestHost?: string,
    /** What a start of the app itself does, also where main shows its static build. */
    app = false,
  ): Promise<MainPreviewStatus> {
    const own = await this.ownStatus(projectId, requestHost, false, app);
    const links = this.deps.links();
    const uses = await links.uses(projectId, `main:${projectId}`, requestHost);
    const usedBy = links.holderNames(this.read(projectId)?.usedBy ?? []);
    return { ...own, ...(uses.length > 0 ? { uses } : {}), ...(usedBy.length > 0 ? { usedBy } : {}) };
  }

  /** {@link status} without the projects it uses and the previews it runs for. */
  async ownStatus(
    projectId: string,
    requestHost?: string,
    held = false,
    app = false,
  ): Promise<MainPreviewStatus> {
    const project = this.project(projectId);
    if (this.interrupted(projectId)) {
      // `held`: the caller holds the lock already (KeyedMutex is not re-entrant).
      await (held
        ? this.reconcileHeld(projectId)
        : this.lock.run(projectId, () => this.reconcileHeld(projectId)));
    }
    const state = this.read(projectId);
    const asked = app || askedFor(state);
    const target = this.target(projectId, asked || (state?.kind === 'command' && isUp(state)));
    if ((isUp(state) ? state?.kind : target?.kind) === 'command')
      return this.commandStatus(projectId, state, target, requestHost);
    const service = this.composeService(projectId);
    const label = service ? composePreviewLabel(service) : null;
    const unavailable = asked && !target ? NO_APP : await this.unavailableReason(project.path, service);
    const idle: MainPreviewStatus = {
      runId: null,
      targetId: 'main',
      status: 'stopped',
      kind: 'compose',
      terminalId: null,
      command: null,
      port: null,
      url: null,
      detectedCommand: label,
      error: null,
      logs: null,
      ...(unavailable ? { unavailable } : {}),
    };
    if (!state || state.status === 'stopped') return idle;
    const port = state.port;
    const base: MainPreviewStatus = {
      ...idle,
      command: state.service && state.file && state.containerPort ? labelOf(state) : label,
      port,
      url: port ? previewUrl(port, requestHost) : null,
    };
    if (state.status === 'failed')
      return {
        ...base,
        status: 'failed',
        error: state.error ?? 'the preview failed',
        logs: state.logs ?? null,
      };
    if (state.status === 'starting' && this.jobs.has(projectId)) return { ...base, status: 'starting' };
    await this.deps.docker.ready();
    if (!this.deps.docker.status.available)
      return { ...base, status: 'exited', error: 'the Docker engine is not reachable' };
    const engine = await composeServiceReport({
      project: mainPreviewComposeProjectName(projectId),
      service: state.service ?? service?.compose.service ?? '',
      env: this.deps.docker.cliEnv(),
    });
    if (engineRuns(engine.state)) {
      if (!port) return { ...base, status: 'running' };
      const seen = await this.deps.framing.look(
        `main:${projectId}`,
        startKeyOf(state),
        runnerPreviewUrl('compose', appPort(this.deps.db, port), this.deps.config.dockerHost),
        { dir: this.project(projectId).path, chosen: chosenPage(this.deps.db, projectId) },
      );
      return { ...base, status: 'running', ...seen };
    }
    // `starting` without a job here: a restart left it and the engine could not be asked yet.
    if (state.status === 'starting') return { ...base, status: 'failed', error: RESTARTED };
    // The same `ps` says whether the containers vanished: no second call per poll.
    const observed = { gone: engine.gone, startKey: startKeyOf(state) };
    if (
      state.status === 'running' &&
      (held
        ? await this.releaseVanishedHeld(projectId, observed)
        : await this.lock.run(projectId, () => this.releaseVanishedHeld(projectId, observed)))
    ) {
      return { ...base, status: 'failed', error: VANISHED, logs: null };
    }
    const name = state.service ?? service?.compose.service;
    return {
      ...base,
      status: 'exited',
      error: name ? `the "${name}" container is not running` : 'the preview container is not running',
    };
  }

  private async commandStatus(
    projectId: string,
    state: MainPreviewState | null,
    target: Target | null,
    requestHost?: string,
  ): Promise<MainPreviewStatus> {
    const detectedCommand = target?.kind === 'command' ? target.command : null;
    const idle: MainPreviewStatus = {
      runId: null,
      targetId: 'main',
      status: 'stopped',
      kind: 'command',
      terminalId: null,
      command: null,
      port: null,
      url: null,
      detectedCommand,
      error: null,
      logs: null,
    };
    if (!state || state.status === 'stopped') return idle;
    const { port } = state;
    const base: MainPreviewStatus = {
      ...idle,
      command: state.command ?? detectedCommand,
      port,
      url: port ? previewUrl(port, requestHost) : null,
      terminalId: state.terminalId ?? null,
    };
    if (state.status === 'failed')
      return {
        ...base,
        status: 'failed',
        terminalId: null,
        error: state.error ?? 'the preview failed',
        logs: state.logs ?? null,
      };
    // A rebuild after a merge has no server for a while either.
    if (this.jobs.has(projectId)) return { ...base, status: 'starting' };
    const runs = state.terminalId ? await terminalRuns(this.deps.ptyd, state.terminalId) : false;
    if (runs === null) return { ...base, status: 'exited', error: 'the runner is not reachable' };
    if (!runs) return { ...base, status: 'exited', error: 'the preview command is not running' };
    if (!port) return { ...base, status: 'running' };
    const seen = await this.deps.framing.look(
      `main:${projectId}`,
      startKeyOf(state),
      runnerPreviewUrl('command', appPort(this.deps.db, port), this.deps.config.dockerHost),
      { dir: this.project(projectId).path, chosen: chosenPage(this.deps.db, projectId) },
    );
    return { ...base, status: 'running', ...seen };
  }

  /** What its previews open from now on; the assistant and a person choose it. */
  choosePage(projectId: string, page: string): void {
    this.project(projectId);
    writeProjectSettings(this.deps.db, projectId, { [PREVIEW_PAGE_KEY]: page });
  }

  /** Whether what runs has the newest work of main. */
  async age(projectId: string): Promise<AppAge> {
    if (this.jobs.has(projectId)) return 'rebuilding';
    const built = this.read(projectId)?.commit;
    const now = built && (await headOf(this.project(projectId).path));
    if (!now) return 'unknown';
    return now === built ? 'newest' : 'older';
  }

  /** The last lines an app that runs as a command printed; null for one in a container. */
  async output(projectId: string): Promise<string | null> {
    const terminalId = this.read(projectId)?.terminalId;
    return terminalId ? outputTail(this.deps.ptyd, terminalId) : null;
  }

  /** Probes the running preview's headers again (the app may have changed since the last probe). */
  async recheckFraming(projectId: string, requestHost?: string): Promise<MainPreviewStatus> {
    this.deps.framing.forget(`main:${projectId}`);
    return this.status(projectId, requestHost);
  }

  /**
   * At boot and whenever the engine answers again: reconciles every project's start that core did
   * not see end, and releases every `running` whose containers vanished (an engine reset), which
   * frees its port. Each runs under its project's lock and is idempotent, like the lazy ones in
   * {@link status} and {@link refresh}.
   */
  async reconcileInterrupted(): Promise<void> {
    for (const row of this.deps.db
      .select({ projectId: projectSettings.projectId })
      .from(projectSettings)
      .all()) {
      if (this.interrupted(row.projectId)) {
        await this.lock.run(row.projectId, () => this.reconcileHeld(row.projectId)).catch(() => undefined);
      } else if (this.read(row.projectId)?.status === 'running') {
        await this.lock
          .run(row.projectId, () => this.releaseVanishedHeld(row.projectId))
          .catch(() => undefined);
      }
    }
  }

  /**
   * Starts main's preview: 409 without a preview service, and for a compose one without the engine or
   * without the compose file in main. A start while one is starting cancels the first. The projects
   * it uses start first (`fresh`: also those that run already), unless `alone`. Returns `starting`.
   */
  async start(
    projectId: string,
    requestHost?: string,
    { alone = false, fresh = false, app = false, docker = false }: StartMainPreviewBody = {},
  ): Promise<MainPreviewStatus> {
    this.project(projectId);
    const links = this.deps.links();
    const linking = !alone && links.needsOthers(projectId);
    if (!linking) await links.drop(`main:${projectId}`);
    await this.lock.run(projectId, () =>
      this.startHeld(projectId, {
        linking,
        fresh,
        urls: {},
        usedBy: this.read(projectId)?.usedBy ?? [],
        linked: false,
        app: !docker && (app || askedFor(this.read(projectId))),
        docker,
      }),
    );
    const state = this.read(projectId);
    const label = state?.kind === 'command' ? (state.command ?? null) : state ? labelOf(state) : null;
    return {
      runId: null,
      targetId: 'main',
      status: 'starting',
      kind: state?.kind ?? 'compose',
      terminalId: null,
      command: label,
      port: state?.port ?? null,
      url: state?.port ? previewUrl(state.port, requestHost) : null,
      detectedCommand: label,
      error: null,
      logs: null,
    };
  }

  /**
   * Starts the project's preview again with its files as they are now, on the port it had, so the
   * previews it runs for find it at the same address. One that runs only for them keeps doing so.
   */
  async restart(projectId: string, requestHost?: string): Promise<MainPreviewStatus> {
    this.project(projectId);
    const linked = await this.lock.run(projectId, async () => {
      await this.reconcileHeld(projectId);
      const state = this.read(projectId);
      if (!state || state.status === 'stopped') return false;
      const { port, usedBy = [], urls = {} } = state;
      // A failed one gave its port back.
      if (!isUp(state) && usedBy.length > 0 && !(await this.portIsFree(projectId, port)))
        throw conflict('its address was given to another preview; restart the preview that uses it instead');
      if (!state.linked) return false;
      await this.startHeld(projectId, {
        linking: false,
        urls: this.deps.links().stillAllowed(projectId, urls),
        usedBy,
        linked: true,
        app: askedFor(state),
      });
      return true;
    });
    return linked ? this.status(projectId, requestHost) : this.start(projectId, requestHost);
  }

  private async portIsFree(projectId: string, port: number | null): Promise<boolean> {
    const kind = this.kindOf(projectId);
    return (
      !kind ||
      (await this.deps.withPorts(() => this.deps.allocatePort(projectId, kind, new Set(), port))) === port
    );
  }

  /**
   * For another preview (`holder`), with the addresses this one needs itself: goes on when it runs or
   * starts with them already, else (or when `fresh`) starts it. {@link settled} waits for it.
   */
  async ensure(
    projectId: string,
    holder: string,
    urls: Record<string, string>,
    fresh = false,
  ): Promise<void> {
    this.project(projectId);
    await this.lock.run(projectId, async () => {
      await this.reconcileHeld(projectId);
      const before = this.read(projectId);
      const usedBy = [...new Set([...(before?.usedBy ?? []), holder])];
      const job = this.jobs.get(projectId);
      const up = job
        ? // One that still waits for projects of its own may wait for this very start.
          !job.linking
        : isUp(before) && (await this.ownStatus(projectId, undefined, true)).status === 'running';
      const state = this.read(projectId);
      const has = state?.urls ?? {};
      const fits =
        Object.entries(urls).every(([name, url]) => has[name] === url) &&
        Object.keys(this.deps.links().stillAllowed(projectId, has)).length === Object.keys(has).length;
      if (!fresh && up && state && fits) {
        this.write(projectId, { ...state, usedBy });
        return;
      }
      await this.startHeld(projectId, {
        linking: false,
        urls,
        usedBy,
        linked: !isUp(before) || before?.linked === true,
        app: askedFor(before),
      });
    });
  }

  /** Resolves when no start or rebuild of the project goes on, or once `cancelled`. */
  async settled(projectId: string, cancelled: () => boolean): Promise<void> {
    for (let job = this.jobs.get(projectId); job && !cancelled(); job = this.jobs.get(projectId))
      await settlesWithin(job.done, 200).then((done) =>
        // The entry of a cancelled start is the stop's to remove.
        done && this.jobs.get(projectId) === job
          ? new Promise((resolve) => setTimeout(resolve, 20))
          : undefined,
      );
  }

  /** What main's preview would run; null when it has none. */
  kindOf(projectId: string): 'compose' | 'command' | null {
    return this.target(projectId)?.kind ?? null;
  }

  /** The projects whose preview is up, with the previews they run for. */
  held(): { projectId: string; usedBy: string[]; linked: boolean }[] {
    return this.deps.db
      .select({ projectId: projectSettings.projectId })
      .from(projectSettings)
      .all()
      .flatMap(({ projectId }) => {
        const state = this.read(projectId);
        return state && isUp(state) && (state.linked || state.usedBy?.length)
          ? [{ projectId, usedBy: state.usedBy ?? [], linked: state.linked === true }]
          : [];
      });
  }

  /** Whether `holder` counts on this project's preview now. */
  servesHolder(projectId: string, holder: string): boolean {
    return this.read(projectId)?.usedBy?.includes(holder) ?? false;
  }

  /** Forgets holders that are gone; what was started only for them stops with the last one. */
  async releaseHolders(projectId: string, gone: ReadonlySet<string>): Promise<void> {
    await this.lock.run(projectId, async () => {
      const state = this.read(projectId);
      if (!state) return;
      const usedBy = (state.usedBy ?? []).filter((holder) => !gone.has(holder));
      if (usedBy.length === 0 && state.linked && isUp(state)) await this.stopHeld(projectId);
      else this.write(projectId, { ...state, usedBy });
    });
  }

  private async startHeld(
    projectId: string,
    opts: {
      linking: boolean;
      fresh?: boolean;
      urls: Record<string, string>;
      usedBy: string[];
      linked: boolean;
      app: boolean;
      docker?: boolean;
    },
  ): Promise<void> {
    const project = this.project(projectId);
    const service = opts.docker ? this.composeService(projectId) : null;
    const target: Target | null = opts.docker
      ? service && { kind: 'compose', service }
      : this.target(projectId, opts.app);
    if (!target) {
      if (opts.app) throw conflict(NO_APP, 'no_app');
      throw new HttpError(409, 'no_compose_preview', NO_COMPOSE_SERVICE, {
        hint: 'add a service with `compose:` and `preview: true` to .emberline/worktree.yml and approve it',
      });
    }
    if (target.kind === 'compose') {
      const { service } = target;
      await this.deps.docker.ready();
      if (!this.deps.docker.status.available || !this.deps.config.dockerHost) {
        throw conflict(composeEngineOffMessage(service.name, this.deps.docker.status));
      }
      if (!existsSync(path.join(project.path, service.compose.file))) {
        throw conflict(missingComposeFile(service.compose.file), 'compose_file_missing');
      }
    }
    const generation = this.nextGeneration(projectId);
    const portBefore = this.read(projectId)?.port;
    await this.stopHeld(projectId);
    const env = await this.deps.envForMain(projectId);
    const { linking, fresh, urls, usedBy, linked, app } = opts;
    assertPreviewsGuarded(this.deps.db, this.deps.ptyd);
    const port = await this.deps.withPorts(async () => {
      const port = await this.deps.allocatePort(projectId, target.kind, new Set(), portBefore);
      this.write(projectId, {
        status: 'starting',
        port,
        startedAt: new Date().toISOString(),
        ...(target.kind === 'compose'
          ? {
              file: target.service.compose.file,
              service: target.service.compose.service,
              containerPort: target.service.compose.port,
            }
          : { kind: 'command', command: target.command }),
        ...(Object.keys(urls).length > 0 ? { urls } : {}),
        ...(usedBy.length > 0 ? { usedBy } : {}),
        ...(linked ? { linked } : {}),
        ...(app ? { app } : {}),
      });
      return port;
    });
    this.launch(projectId, project, target, port, {
      env,
      urls,
      generation,
      linking,
      fresh,
      refresh: false,
    });
  }

  /** A person's Stop: ends a start still going, takes the project down (volumes kept), frees the port. */
  async stop(projectId: string, requestHost?: string): Promise<MainPreviewStatus> {
    this.project(projectId);
    await this.lock.run(projectId, () => this.stopHeld(projectId));
    void this.deps.links().release();
    return this.status(projectId, requestHost);
  }

  /**
   * After a merge into main: a running preview is rebuilt (`up -d --build`, a fresh override) on the
   * same port. A failure is recorded as `failed` with the logs tail. Resolves when it ended; never throws.
   */
  async refresh(projectId: string): Promise<void> {
    const job = await this.lock
      .run(projectId, async () => {
        await this.reconcileHeld(projectId);
        const state = this.read(projectId);
        if (state?.status !== 'running' || !state.port || this.jobs.has(projectId)) return null;
        // Under the lock already (KeyedMutex is not re-entrant).
        if ((await this.ownStatus(projectId, undefined, true)).status !== 'running') return null;
        const project = this.project(projectId);
        const env = await this.deps.envForMain(projectId);
        const again = {
          env,
          urls: this.deps.links().stillAllowed(projectId, state.urls ?? {}),
          generation: this.nextGeneration(projectId),
          linking: false,
          refresh: true,
        };
        if (state.kind === 'command') {
          const target = this.target(projectId, true);
          if (target?.kind !== 'command') {
            await this.stopHeld(projectId);
            this.write(projectId, { ...state, status: 'failed', error: CHANGED, logs: null });
            return null;
          }
          if (state.terminalId) await closeTerminal(this.deps.ptyd, state.terminalId);
          this.write(projectId, { ...state, command: target.command });
          return this.launch(projectId, project, target, state.port, again);
        }
        const service = this.composeService(projectId);
        if (!service || !existsSync(path.join(project.path, service.compose.file))) {
          await this.stopHeld(projectId);
          this.write(projectId, {
            ...state,
            status: 'failed',
            error: `the refresh after a merge failed: ${service ? missingComposeFile(service.compose.file) : NO_COMPOSE_SERVICE}`,
            logs: null,
          });
          return null;
        }
        this.write(projectId, {
          ...state,
          file: service.compose.file,
          service: service.compose.service,
          containerPort: service.compose.port,
        });
        return this.launch(projectId, project, { kind: 'compose', service }, state.port, again);
      })
      .catch(() => null);
    await job?.done;
  }

  /**
   * A Docker page Stop or Remove of `name` (the main preview project): through the main preview stop
   * when it is started (state stopped, port free), then the project's `down` if that did not run it.
   */
  takeDown(
    projectId: string,
    name: string,
    env: Record<string, string>,
    action: 'stop' | 'remove',
  ): Promise<DownResult> {
    const opts = action === 'remove' ? CLEANUP_DOWN : {};
    return this.lock.run(projectId, async () => {
      const state = this.read(projectId);
      if (state?.kind !== 'command' && ((state && state.status !== 'stopped') || this.jobs.has(projectId))) {
        let taken: DownResult | undefined;
        await this.stopHeld(projectId, {
          volumes: action === 'remove',
          onDown: (project, down) => {
            if (project === name) taken = down;
          },
        });
        if (taken) return taken;
      }
      return composeDown(name, env, opts);
    });
  }

  /** Stops the previews of every project; answers how many could not be stopped. */
  async stopAll(): Promise<number> {
    const rows = this.deps.db.select({ id: projects.id }).from(projects).all();
    const stopped = await Promise.allSettled(
      rows
        .filter(({ id }) => this.jobs.has(id) || (this.read(id)?.status ?? 'stopped') !== 'stopped')
        .map(({ id }) => this.lock.run(id, () => this.stopHeld(id))),
    );
    return stopped.filter(({ status }) => status === 'rejected').length;
  }

  /** Before a project is deleted: ends a start still going and takes the preview down with its volumes and images. */
  async removeForProject(projectId: string): Promise<void> {
    // Kept for good once the project is gone (ids are never reused), or until a failed delete calls
    // cancelRemove: a start abandoned by the stop below is taken down with CLEANUP_DOWN when it
    // settles, even while the project row still exists.
    this.deleting.add(projectId);
    await this.lock.run(projectId, async () => {
      this.nextGeneration(projectId);
      await this.stopHeld(projectId, { volumes: true });
    });
  }

  /** Before a project is deleted: ends its command preview. */
  async stopCommand(projectId: string): Promise<void> {
    await this.lock.run(projectId, async () => {
      if (this.read(projectId)?.kind === 'command') await this.stopHeld(projectId);
    });
  }

  /** The project delete failed after {@link removeForProject}: the project stays, so its previews are ordinary again. */
  cancelRemove(projectId: string): void {
    this.deleting.delete(projectId);
  }

  /** Ports main previews hold (`starting` or `running`), except `exceptProjectId`'s. */
  reservedPorts(exceptProjectId?: string): Set<number> {
    const ports = new Set<number>();
    for (const row of this.deps.db.select().from(projectSettings).all()) {
      if (row.projectId === exceptProjectId) continue;
      const parsed = MainPreviewState.safeParse(
        (row.settings as Record<string, unknown> | null)?.[MAIN_PREVIEW_KEY],
      );
      if (!parsed.success || parsed.data.port === null) continue;
      if (parsed.data.status === 'starting' || parsed.data.status === 'running') ports.add(parsed.data.port);
    }
    return ports;
  }

  /**
   * `up` and the readiness checks in the background. Its outcome is recorded only while it is the
   * project's current job: a stop or a newer start cancels it.
   */
  private launch(
    projectId: string,
    main: { id: string; path: string; slug: string },
    what: Target,
    firstPort: number,
    {
      env,
      urls,
      generation,
      linking,
      fresh,
      refresh,
    }: {
      env: Record<string, string>;
      urls: Record<string, string>;
      generation: number;
      linking: boolean;
      /** `linking` also restarts the projects that run already. */
      fresh?: boolean;
      refresh: boolean;
    },
  ): Job {
    const project = mainPreviewComposeProjectName(projectId);
    const job: Job = {
      execId: `main-preview-${projectId}-${randomUUID()}`,
      cancelled: false,
      abandoned: false,
      generation,
      done: Promise.resolve(),
      linking,
    };
    /** That of its address; the engine may already use the one it was given. */
    let port = firstPort;
    const target = { hostPort: appPort(this.deps.db, port) };
    let commit: Promise<string | undefined> | undefined;
    const current = () => !job.cancelled && this.jobs.get(projectId) === job && this.hasProject(projectId);
    const patch = (fields: Partial<MainPreviewState>) => {
      const state = this.read(projectId);
      if (state) this.write(projectId, { ...state, ...fields });
    };
    const taken = new Set<number>();
    const reallocate = () =>
      this.deps.withPorts(async () => {
        if (!current()) throw new Error('the preview was stopped');
        taken.add(port);
        port = await this.deps.allocatePort(projectId, 'compose', taken);
        patch({ port });
        return appPort(this.deps.db, port);
      });
    const run = async (): Promise<ComposePreviewOutcome> => {
      let addresses = urls;
      if (linking) {
        const others = await this.deps
          .links()
          .bring(projectId, `main:${projectId}`, what.kind, () => !current(), fresh);
        if (!current()) return { ok: false, cancelled: true };
        if (!others.ok) return others;
        addresses = others.urls;
        patch({ urls: addresses });
        job.linking = false;
      }
      commit = headOf(main.path);
      if (what.kind === 'command')
        return runMainCommand(
          {
            project: main,
            workspacesDir: this.deps.config.workspacesDir,
            config: loadApprovedWorktreeConfig(this.deps.db, projectId)?.config ?? null,
            command: what.command,
            app: what.app,
            open: !this.deps.links().linked(projectId),
            port,
            appPort: appPort(this.deps.db, port),
            setupEnv: env,
            urls: addresses,
          },
          this.deps.ptyd,
          this.deps.timing(),
          {
            execId: job.execId,
            cancelled: () => job.cancelled,
            started: (terminalId) => patch({ terminalId }),
          },
        );
      const { file, service, port: containerPort, memory } = what.service.compose;
      return runComposePreview(
        Object.assign(target, {
          worktreePath: main.path,
          project,
          file,
          service,
          containerPort,
          engineHost: engineHostName(this.deps.config.dockerHost ?? ''),
          limits: this.deps.config.previewLimits,
          memory,
          env,
          urls: addresses,
          values: composeValuesEnv(this.deps.db, projectId),
        }),
        this.deps.timing(),
        { execId: job.execId, cancelled: () => job.cancelled, reallocate },
      );
    };
    this.jobs.set(projectId, job);
    job.done = run()
      .catch((error: unknown): ComposePreviewOutcome => {
        if (what.kind === 'compose') throw error;
        return { ok: false, error: (error as Error).message, logs: null };
      })
      .then(async (outcome) => {
        const built = await commit;
        if (!current()) return;
        if (outcome.ok) {
          const {
            error: _error,
            logs: _logs,
            commit: _commit,
            ...rest
          } = this.read(projectId) ?? { status: 'running', port: null, startedAt: null };
          this.write(projectId, {
            ...rest,
            status: 'running',
            port,
            ...(built ? { commit: built } : {}),
            ...(refresh ? { refreshedAt: new Date().toISOString() } : {}),
          });
          return;
        }
        if (outcome.cancelled) return;
        // Take down what it left (a container that exited, a half-built project) and free its port.
        if (what.kind === 'compose') await composeDown(project, env);
        if (!current()) return;
        void this.deps.links().release();
        patch({
          status: 'failed',
          error: refresh ? `the refresh after a merge failed: ${outcome.error}` : outcome.error,
          logs: outcome.logs,
        });
        this.deps
          .log?.()
          ?.warn(
            { projectId, project, error: outcome.error },
            refresh ? 'main preview refresh failed' : 'main preview failed',
          );
      })
      .catch(() => undefined)
      .finally(() => {
        // A cancelled job's entry is the stop's to remove, once its down ran.
        if (this.jobs.get(projectId) === job && !job.cancelled) this.jobs.delete(projectId);
      });
    // A start a stop gave up waiting for may still have created containers: take them down when it
    // settles, unless the project started another preview meanwhile (under its lock).
    void job.done
      .then(async () => {
        // A command closes its own terminal once it sees that it was cancelled.
        if (!job.abandoned || what.kind === 'command') return;
        await this.lock.run(projectId, async () => {
          const gone = !this.hasProject(projectId) || this.deleting.has(projectId);
          if (!gone && this.generations.get(projectId) !== job.generation) return;
          await composeDown(project, env, gone ? CLEANUP_DOWN : {});
        });
      })
      .catch(() => undefined);
    return job;
  }

  /**
   * Ends what the last start began: cancels a job still going (bounded, cancelled once more after a
   * short delay) and takes the project down (`volumes`: with its volumes and images, whether or not
   * it runs), then records it stopped with no port. Callers hold the project's lock.
   */
  private async stopHeld(
    projectId: string,
    {
      volumes = false,
      onDown,
    }: { volumes?: boolean; onDown?: (project: string, down: DownResult) => void } = {},
  ): Promise<void> {
    const state = this.read(projectId);
    const job = this.jobs.get(projectId);
    if (job) {
      job.cancelled = true;
      const { stopSettleMs, cancelRetryMs } = this.deps.timing();
      await cancelCommand(job.execId);
      let settled = await settlesWithin(job.done, cancelRetryMs);
      if (!settled) {
        await cancelCommand(job.execId);
        settled = await settlesWithin(job.done, Math.max(0, stopSettleMs - cancelRetryMs));
      }
      if (!settled) job.abandoned = true;
    }
    const terminalId = this.read(projectId)?.terminalId;
    if (terminalId) await closeTerminal(this.deps.ptyd, terminalId);
    const started = Boolean(state && state.status !== 'stopped');
    if ((started && state?.kind !== 'command') || volumes) {
      const env = this.deps.docker.cliEnv();
      if (env.DOCKER_HOST) {
        const project = mainPreviewComposeProjectName(projectId);
        const down = await composeDown(project, env, volumes ? CLEANUP_DOWN : {});
        onDown?.(project, down);
        if (!down.ok)
          this.deps
            .log?.()
            ?.warn({ projectId, output: down.output.slice(-500) }, 'main preview: down failed');
      }
    }
    if (job && this.jobs.get(projectId) === job) this.jobs.delete(projectId);
    if (started && state) this.write(projectId, { status: 'stopped', port: null, startedAt: null });
  }

  /** A stored `starting` with no job in this process: core restarted before that start ended. */
  private interrupted(projectId: string): boolean {
    return this.read(projectId)?.status === 'starting' && !this.jobs.has(projectId);
  }

  /**
   * Settles an interrupted start (callers hold the project's lock; a no-op otherwise): `running`
   * when the engine runs the service (or says starting, or cannot tell), else its project is taken
   * down and it is `failed` with the restart hint, which frees the port. While the engine does not
   * answer it stays as it is, to be settled on a later touch.
   */
  private async reconcileHeld(projectId: string): Promise<void> {
    if (!this.interrupted(projectId)) return;
    const state = this.read(projectId)!;
    if (state.kind === 'command') {
      if (state.terminalId) await closeTerminal(this.deps.ptyd, state.terminalId);
      this.write(projectId, { ...state, status: 'failed', error: RESTARTED, logs: null });
      return;
    }
    const project = mainPreviewComposeProjectName(projectId);
    if (!this.deps.docker.host) {
      // No engine at all now: nothing of it can run.
      this.write(projectId, { ...state, status: 'failed', error: RESTARTED, logs: null });
      return;
    }
    await this.deps.docker.ready();
    const env = this.deps.docker.cliEnv();
    if (!env.DOCKER_HOST) return;
    const engine = await composeServiceStatus({
      project,
      service: state.service ?? this.composeService(projectId)?.compose.service ?? '',
      env,
    });
    if (engineRuns(engine)) {
      this.write(projectId, { ...state, status: 'running' });
      return;
    }
    const down = await composeDown(project, env);
    if (!down.ok)
      this.deps
        .log?.()
        ?.warn({ projectId, output: down.output.slice(-500) }, 'main preview: down after a restart failed');
    this.write(projectId, { ...state, status: 'failed', error: RESTARTED, logs: null });
  }

  /**
   * A stored `running` with no container left (`ps --all` lists none): taken down (the networks a
   * reset left) and `failed`, which frees its port. Exited containers, a start or refresh still
   * going, or an engine that does not answer change nothing. Callers hold the project's lock.
   * `observed`: the caller's `ps` answer, used while the start it was read for is still the stored one.
   */
  private async releaseVanishedHeld(
    projectId: string,
    observed?: { gone: boolean | null; startKey: string },
  ): Promise<boolean> {
    const state = this.read(projectId);
    if (state?.status !== 'running' || state.kind === 'command' || this.jobs.has(projectId)) return false;
    await this.deps.docker.ready();
    const env = this.deps.docker.cliEnv();
    if (!env.DOCKER_HOST) return false;
    const project = mainPreviewComposeProjectName(projectId);
    // A `ps` read before waiting for the lock counts only if no start or refresh happened since.
    const gone =
      observed && observed.startKey === startKeyOf(state)
        ? observed.gone
        : await composeProjectGone(project, env);
    if (gone !== true) return false;
    const down = await composeDown(project, env);
    if (!down.ok)
      this.deps
        .log?.()
        ?.warn(
          { projectId, output: down.output.slice(-500) },
          'main preview: down after its containers vanished failed',
        );
    this.write(projectId, { ...state, status: 'failed', error: VANISHED, logs: null });
    return true;
  }

  private async unavailableReason(
    mainPath: string,
    service: WorktreeComposeService | null,
  ): Promise<string | null> {
    if (!service) return NO_COMPOSE_SERVICE;
    if (this.deps.config.dockerHost) await this.deps.docker.ready();
    if (!this.deps.docker.status.available || !this.deps.config.dockerHost) {
      return composeEngineOffMessage(service.name, this.deps.docker.status);
    }
    if (!existsSync(path.join(mainPath, service.compose.file)))
      return missingComposeFile(service.compose.file);
    return null;
  }

  /**
   * What main's preview runs. A plain command counts for a project linked to another one of its group,
   * for an app without pages to show by themselves, such as an API, and with `command`: when a person
   * asked for the app, or for a preview that runs already. Any other project keeps the static build of
   * main. As for a run, the command stands in while the compose file is not there yet; for an app that
   * was asked for, also while the Docker engine is not there.
   */
  private target(projectId: string, command = false): Target | null {
    const service = this.composeService(projectId);
    const { path: main } = this.project(projectId);
    const linked = this.deps.links().linked(projectId);
    const there = service && existsSync(path.join(main, service.compose.file));
    if (service && (linked || command ? there && (linked || this.deps.docker.status.available) : true))
      return { kind: 'compose', service };
    const app = detectAppStart(main);
    if (!linked && !command && (!app || app.pages)) return null;
    const services = loadApprovedWorktreeConfig(this.deps.db, projectId)?.config.services ?? [];
    const own = services.find((s) => s.preview && s.command) ?? (service && services.find((s) => s.command));
    if (own?.command) return { kind: 'command', command: own.command, app: null };
    if (app) return { kind: 'command', command: app.command, app };
    return service ? { kind: 'compose', service } : null;
  }

  private composeService(projectId: string): WorktreeComposeService | null {
    const service = approvedPreviewService(this.deps.db, projectId);
    return service && isComposeService(service) ? service : null;
  }

  private nextGeneration(projectId: string): number {
    const generation = (this.generations.get(projectId) ?? 0) + 1;
    this.generations.set(projectId, generation);
    return generation;
  }

  private project(projectId: string): { id: string; path: string; slug: string } {
    const row = this.deps.db
      .select({ id: projects.id, path: projects.path, slug: projects.slug })
      .from(projects)
      .where(eq(projects.id, projectId))
      .get();
    if (!row) throw notFound('no such project');
    return row;
  }

  private hasProject(projectId: string): boolean {
    return Boolean(
      this.deps.db.select({ id: projects.id }).from(projects).where(eq(projects.id, projectId)).get(),
    );
  }

  private read(projectId: string): MainPreviewState | null {
    const parsed = MainPreviewState.safeParse(readProjectSettings(this.deps.db, projectId)[MAIN_PREVIEW_KEY]);
    return parsed.success ? parsed.data : null;
  }

  /** Replaces the state; a project deleted meanwhile has none to keep. */
  private write(projectId: string, state: MainPreviewState): void {
    if (!this.hasProject(projectId)) return;
    writeProjectSettings(this.deps.db, projectId, { [MAIN_PREVIEW_KEY]: state });
  }
}

/** Whether a person asked for the app itself, and has not stopped it since. */
function askedFor(state: MainPreviewState | null): boolean {
  return state?.app === true && state.status !== 'stopped';
}

/** Whether it holds its port: starting or running. */
function isUp(state: MainPreviewState | null): boolean {
  return state?.status === 'starting' || state?.status === 'running';
}

/** What `compose ps` says counts as running: running, starting, or it could not tell. */
function engineRuns(state: Awaited<ReturnType<typeof composeServiceStatus>>): boolean {
  return state === 'running' || state === 'starting' || state === 'unknown';
}

/** One start (or refresh) of the preview: a `ps` answer counts only for the start it was read for. */
function startKeyOf(state: MainPreviewState): string {
  return `${state.startedAt}|${state.refreshedAt ?? ''}|${state.port}`;
}

function labelOf(state: MainPreviewState): string {
  return `docker compose up ${state.service} (${state.file}, port ${state.containerPort})`;
}
