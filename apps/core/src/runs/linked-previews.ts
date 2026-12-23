/**
 * Previews of a group's projects that run together: before a preview starts, the projects it uses
 * start from main, the ones they need first, and the app gets their addresses in variables. One
 * preview of a project serves every preview that uses it; one that no person started stops with the
 * last of them. A preview is named by its holder key: `run:<run id>` or `main:<project id>`.
 */
import {
  PREVIEW_USES_MAX,
  type PreviewUse,
  previewUrlVariables,
  type RunPreviewStatus,
} from '@emberline/protocol';
import { eq, inArray, or } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { projectGroupUses, projects, runs, tickets } from '../db/schema.js';
import { projectIsLocalOnly } from '../endpoints/local-only.js';
import { HttpError } from '../errors.js';
import { groupOf } from '../project-groups/store.js';
import type { BringOutcome, MainPreviews, PreviewLinks } from './main-preview.js';
import { previewUrl } from './preview-url.js';

type Kind = 'compose' | 'command';

/** The runner's name on the compose network; previews of the engine's containers reach it there too. */
const RUNNER_HOST = 'runner';

interface Plan {
  /** The projects to start, each after those it uses. */
  start: string[];
  leftOut: Map<string, NonNullable<PreviewUse['leftOut']>>;
  names: Map<string, string>;
  variables: Map<string, string>;
  /** Whose addresses a project gets: never one for local models only when it may use the cloud itself. */
  uses: (projectId: string) => string[];
}

export interface LinkedPreviewsDeps {
  db: Db;
  main: Pick<
    MainPreviews,
    'ensure' | 'settled' | 'ownStatus' | 'kindOf' | 'held' | 'servesHolder' | 'releaseHolders'
  >;
  /** The engine's name on the compose network. */
  engineHost: () => string;
  /** A run's preview without the projects it uses; null when the run is gone. */
  runStatus: (runId: string) => Promise<Pick<RunPreviewStatus, 'status' | 'kind'> | null>;
  /** Whether the engine or the runner can say that a preview ended. */
  answers: (kind: Kind) => boolean;
  log?: () => { warn: (obj: object, msg: string) => void } | undefined;
}

export class LinkedPreviews implements PreviewLinks {
  /** The pass going on, or the last one. */
  private pass: Promise<void> = Promise.resolve();
  private next: Promise<void> | null = null;

  constructor(private readonly deps: LinkedPreviewsDeps) {}

  linked(projectId: string): boolean {
    return Boolean(
      this.deps.db
        .select({ id: projectGroupUses.projectId })
        .from(projectGroupUses)
        .where(or(eq(projectGroupUses.projectId, projectId), eq(projectGroupUses.usesId, projectId)))
        .get(),
    );
  }

  needsOthers(projectId: string): boolean {
    return (this.plan(projectId)?.start.length ?? 0) > 0;
  }

  /** What a start of the project brings up, nearest first until {@link PREVIEW_USES_MAX}; null when it uses none. */
  private plan(projectId: string): Plan | null {
    const { db, main } = this.deps;
    const direct = db.select().from(projectGroupUses).where(eq(projectGroupUses.projectId, projectId)).get();
    const group = direct && groupOf(db, projectId);
    if (!group) return null;
    const linked = (id: string) => group.projects.find((p) => p.projectId === id)?.uses ?? [];
    const localOnly = new Set(
      group.projects.map((p) => p.projectId).filter((id) => projectIsLocalOnly(db, id)),
    );
    // For each project, not only the started one: its preview also serves others, which may use the cloud.
    const uses = (id: string) => linked(id).filter((used) => localOnly.has(id) || !localOnly.has(used));
    const names = new Map(
      db
        .select({ id: projects.id, name: projects.name })
        .from(projects)
        .where(
          inArray(
            projects.id,
            group.projects.map((p) => p.projectId),
          ),
        )
        .all()
        .map((p) => [p.id, p.name]),
    );
    const leftOut: Plan['leftOut'] = new Map();
    const chosen = new Set<string>();
    // One that local-only projects use through a project that may use the cloud is that one's to report.
    const met = localOnly.has(projectId) ? uses : linked;
    const queue = [...met(projectId)];
    const seen = new Set([projectId]);
    for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
      if (seen.has(id)) continue;
      seen.add(id);
      if (!localOnly.has(projectId) && localOnly.has(id)) leftOut.set(id, 'local_only');
      else if (!main.kindOf(id)) leftOut.set(id, 'no_preview');
      else if (chosen.size >= PREVIEW_USES_MAX) leftOut.set(id, 'limit');
      else {
        chosen.add(id);
        queue.push(...met(id));
      }
    }
    // Each after what it uses; projects that use each other start in the order they are met.
    const start: string[] = [];
    const visited = new Set<string>();
    const visit = (id: string) => {
      if (!chosen.has(id) || visited.has(id)) return;
      visited.add(id);
      uses(id).forEach(visit);
      start.push(id);
    };
    uses(projectId).forEach(visit);
    const variables = previewUrlVariables(
      group.projects.map((p) => ({ projectId: p.projectId, name: names.get(p.projectId) ?? '' })),
    );
    return { start, leftOut, names, variables, uses };
  }

  /** Where a preview of `kind` reaches one of `up`: both run in the runner, or in containers of the engine. */
  private address(kind: Kind, up: { kind: Kind; port: number }): string {
    if (up.kind === 'compose') return `http://${this.deps.engineHost()}:${up.port}`;
    return `http://${kind === 'command' ? 'localhost' : RUNNER_HOST}:${up.port}`;
  }

  /**
   * Starts what the project uses, one after the other, and waits until each answers. One that runs
   * already goes on, unless `fresh`.
   */
  async bring(
    projectId: string,
    holder: string,
    kind: Kind,
    cancelled: () => boolean,
    fresh = false,
  ): Promise<BringOutcome> {
    const { main } = this.deps;
    const plan = this.plan(projectId);
    if (!plan) return { ok: true, urls: {} };
    await this.drop(holder, plan.start);
    const up = new Map<string, { kind: Kind; port: number }>();
    const urlsFor = (id: string, of: Kind) =>
      Object.fromEntries(
        plan.uses(id).flatMap((used) => {
          const running = up.get(used);
          return running ? [[plan.variables.get(used)!, this.address(of, running)]] : [];
        }),
      );
    for (const id of plan.start) {
      const failed = (error: string, logs: string | null = null): BringOutcome => ({
        ok: false,
        error: `${plan.names.get(id)}, which this project uses, did not start: ${error}`,
        logs,
      });
      if (cancelled()) return { ok: false, error: 'stopped', logs: null };
      try {
        await main.ensure(id, holder, urlsFor(id, main.kindOf(id) ?? 'command'), fresh);
      } catch (error) {
        if (!(error instanceof HttpError)) throw error;
        return failed(error.message);
      }
      await main.settled(id, cancelled);
      if (cancelled()) {
        void this.release();
        return { ok: false, error: 'stopped', logs: null };
      }
      const status = await main.ownStatus(id);
      if (status.status !== 'running' || !status.port)
        return failed(status.error ?? 'it was stopped', status.logs);
      up.set(id, { kind: status.kind, port: status.port });
    }
    return { ok: true, urls: urlsFor(projectId, kind) };
  }

  stillAllowed(projectId: string, urls: Record<string, string>): Record<string, string> {
    const plan = this.plan(projectId);
    const names = new Set(plan?.uses(projectId).map((id) => plan.variables.get(id)));
    return Object.fromEntries(Object.entries(urls).filter(([name]) => names.has(name)));
  }

  /** The projects a preview uses as they are now, then those a start leaves out. */
  async uses(projectId: string, holder: string, requestHost?: string): Promise<PreviewUse[]> {
    const plan = this.plan(projectId);
    if (!plan) return [];
    const direct = new Set(plan.uses(projectId));
    const entry = (id: string) => ({
      projectId: id,
      name: plan.names.get(id) ?? '',
      variable: direct.has(id) ? plan.variables.get(id)! : null,
    });
    const started = await Promise.all(
      plan.start.map(async (id): Promise<PreviewUse> => {
        if (!this.deps.main.servesHolder(id, holder)) return { ...entry(id), status: 'stopped', url: null };
        const { status, port } = await this.deps.main.ownStatus(id);
        const url = status === 'running' && port ? previewUrl(port, requestHost) : null;
        return { ...entry(id), status, url };
      }),
    );
    const left = [...plan.leftOut].map(([id, leftOut]): PreviewUse => ({
      ...entry(id),
      status: 'stopped',
      url: null,
      leftOut,
    }));
    return [...started, ...left];
  }

  /** The holder's preview starts again and needs only `keep` from now on. */
  async drop(holder: string, keep: readonly string[] = []): Promise<void> {
    for (const { projectId, usedBy } of this.deps.main.held())
      if (usedBy.includes(holder) && !keep.includes(projectId))
        await this.deps.main.releaseHolders(projectId, new Set([holder]));
  }

  holderNames(holders: readonly string[]): string[] {
    return holders.flatMap((holder) => {
      const [kind, id] = split(holder);
      if (kind === 'main') {
        const { name } =
          this.deps.db.select({ name: projects.name }).from(projects).where(eq(projects.id, id)).get() ?? {};
        return name ? [name] : [];
      }
      const run = this.deps.db
        .select({ name: projects.name, key: tickets.key })
        .from(runs)
        .innerJoin(projects, eq(projects.id, runs.projectId))
        .leftJoin(tickets, eq(tickets.id, runs.ticketId))
        .where(eq(runs.id, id))
        .get();
      return run ? [run.key ? `${run.name} (${run.key})` : run.name] : [];
    });
  }

  /** Resolves when a pass that began after this call has ended; never rejects. */
  release(): Promise<void> {
    this.next ??= this.pass.then(() => {
      this.next = null;
      this.pass = this.releaseUnused().catch((error: unknown) =>
        this.deps.log?.()?.warn({ error: (error as Error).message }, 'stopping unused previews failed'),
      );
      return this.pass;
    });
    return this.next;
  }

  /** Until a holder's own preview has ended, whatever ended it, it keeps what it uses. */
  private async releaseUnused(): Promise<void> {
    const alive = new Map<string, Promise<boolean>>();
    const isAlive = (holder: string) => {
      const known = alive.get(holder) ?? this.isAlive(holder);
      alive.set(holder, known);
      return known;
    };
    for (const { projectId, usedBy, linked } of this.deps.main.held()) {
      const gone = new Set<string>();
      for (const holder of usedBy) if (!(await isAlive(holder))) gone.add(holder);
      if (gone.size > 0 || (linked && usedBy.length === 0))
        await this.deps.main.releaseHolders(projectId, gone);
    }
  }

  private async isAlive(holder: string): Promise<boolean> {
    const [kind, id] = split(holder);
    const preview =
      kind === 'main' ? await this.deps.main.ownStatus(id).catch(() => null) : await this.deps.runStatus(id);
    if (!preview || preview.status === 'stopped' || preview.status === 'failed') return false;
    return preview.status !== 'exited' || !this.deps.answers(preview.kind);
  }
}

function split(holder: string): [string, string] {
  const colon = holder.indexOf(':');
  return [holder.slice(0, colon), holder.slice(colon + 1)];
}
