/**
 * Previews of a group's projects that run together: before a preview starts, the projects it uses
 * start from main, the ones they need first, and the app gets their addresses in variables. One
 * preview of a project serves every preview that uses it; one that no person started stops with the
 * last of them. A preview is named by its holder key: `run:<run id>` or `main:<project id>`.
 */
import { readFileSync } from 'node:fs';
import { freemem, totalmem } from 'node:os';
import { type PreviewUse, previewUrlVariables, type RunPreviewStatus } from '@emberline/protocol';
import { eq, inArray, or } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { projectGroupUses, projects, runs, tickets } from '../db/schema.js';
import { projectIsLocalOnly } from '../endpoints/local-only.js';
import { HttpError } from '../errors.js';
import { KeyedMutex } from '../keyed-mutex.js';
import { groupOf } from '../project-groups/store.js';
import type { BringOutcome, MainPreviews, PreviewLinks } from './main-preview.js';
import { appPort } from '../previews/password.js';
import { previewUrl } from './preview-url.js';

type Kind = 'compose' | 'command';
type Short = Extract<PreviewUse['leftOut'], 'memory' | 'ports'>;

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

const MIB = 1024 ** 2;

/**
 * Whether one more preview could make the server swap or kill processes: 15% of its memory has to
 * stay free, 512 MB to 2 GB, and 512 MB more for each that starts now and has not taken its own yet.
 */
export function shortOfMemory(free: number, total: number, starting: number): boolean {
  const reserve = Math.min(2_048 * MIB, Math.max(512 * MIB, total * 0.15));
  return free < reserve + starting * 512 * MIB;
}

/**
 * What ZFS gives back of its cache when programs need memory, from its `arcstats`. Linux counts all of
 * it as used, and on a host such as TrueNAS it takes most of what is free.
 */
export function zfsCacheToGiveBack(arcstats: string): number {
  const value = (name: string) =>
    Number(new RegExp(`^${name}\\s+\\d+\\s+(\\d+)$`, 'm').exec(arcstats)?.[1] ?? 0);
  return Math.max(0, value('size') - value('c_min'));
}

/** The memory a new preview could take, and all there is; core sees the host's figures. */
export function serverMemory(): { free: number; total: number } {
  let arcstats = '';
  try {
    arcstats = readFileSync('/proc/spl/kstat/zfs/arcstats', 'utf8');
  } catch {
    // A host without ZFS.
  }
  return { free: freemem() + zfsCacheToGiveBack(arcstats), total: totalmem() };
}

export interface PreviewRoom {
  /** How many starts may go on at the same time. */
  parallel: number;
  /** Why no further preview should start while `starting` others do, or null when one may; `keep` ports stay free. */
  short: (kind: Kind, starting: number, keep: number) => Promise<Short | null>;
}

export interface LinkedPreviewsDeps {
  db: Db;
  main: Pick<
    MainPreviews,
    'ensure' | 'settled' | 'ownStatus' | 'kindOf' | 'held' | 'servesHolder' | 'releaseHolders'
  >;
  /** What the server has room for. */
  room: PreviewRoom;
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
  /** For each holder, what its last start had no room for. */
  private readonly noRoom = new Map<string, Map<string, Short>>();
  private readonly admission = new KeyedMutex();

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

  /** What a start of the project brings up, nearest first; null when it uses none. */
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
    if (up.kind === 'compose') return `http://${this.deps.engineHost()}:${appPort(this.deps.db, up.port)}`;
    return `http://${kind === 'command' ? 'localhost' : RUNNER_HOST}:${appPort(this.deps.db, up.port)}`;
  }

  /**
   * Starts what the project uses, each once those it uses itself answer, a few at the same time, and
   * waits for all. One that runs already goes on, unless `fresh`. Once the server is short of memory
   * or ports, nothing more starts, and the preview goes on with those that are up.
   */
  async bring(
    projectId: string,
    holder: string,
    kind: Kind,
    cancelled: () => boolean,
    fresh = false,
  ): Promise<BringOutcome> {
    const { main, room } = this.deps;
    const plan = this.plan(projectId);
    if (!plan) return { ok: true, urls: {} };
    await this.drop(holder, plan.start);
    const noRoom = new Map<string, Short>();
    this.noRoom.set(holder, noRoom);
    const up = new Map<string, { kind: Kind; port: number }>();
    const urlsFor = (id: string, of: Kind) =>
      Object.fromEntries(
        plan.uses(id).flatMap((used) => {
          const running = up.get(used);
          return running ? [[plan.variables.get(used)!, this.address(of, running)]] : [];
        }),
      );
    let failed: Extract<BringOutcome, { ok: false }> | null = null;
    let starting = 0;
    const ended = () => failed !== null || cancelled();

    /** Asks for the project's preview; false when there is no room for it. One at a time: the next one sees what this one took. */
    const admit = (id: string) =>
      this.admission.run('start', async () => {
        if (ended()) return false;
        const own = main.kindOf(id) ?? 'command';
        const { status } = await main.ownStatus(id);
        if (status !== 'running' && status !== 'starting') {
          // A task's preview takes its own port only at the end.
          const keep = own === kind && split(holder)[0] === 'run' ? 1 : 0;
          // Without a project it needs, it would not work either.
          const missing = plan.uses(id).flatMap((used) => noRoom.get(used) ?? [])[0];
          const outOfMemory = [...noRoom.values()].includes('memory') ? 'memory' : undefined;
          const short = missing ?? outOfMemory ?? (await room.short(own, starting, keep));
          if (short) {
            noRoom.set(id, short);
            await main.releaseHolders(id, new Set([holder]));
            return false;
          }
        }
        await main.ensure(id, holder, urlsFor(id, own), fresh);
        starting++;
        return true;
      });
    const start = async (id: string): Promise<void> => {
      let admitted = false;
      try {
        admitted = await admit(id);
        if (!admitted) return;
        await main.settled(id, ended);
        if (ended()) return;
        const status = await main.ownStatus(id);
        if (status.status === 'running' && status.port) up.set(id, { kind: status.kind, port: status.port });
        else fail(id, status.error ?? 'it was stopped', status.logs);
      } catch (error) {
        if (!(error instanceof HttpError)) throw error;
        fail(id, error.message, null);
      } finally {
        if (admitted) starting--;
      }
    };
    const fail = (id: string, error: string, logs: string | null) => {
      failed ??= {
        ok: false,
        error: `${plan.names.get(id)}, which this project uses, did not start: ${error}`,
        logs,
      };
    };
    await inOrder(plan.start, plan.uses, room.parallel, start, ended);
    if (failed) return failed;
    if (cancelled()) {
      void this.release();
      return { ok: false, error: 'stopped', logs: null };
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
        if (!this.deps.main.servesHolder(id, holder)) {
          const leftOut = this.noRoom.get(holder)?.get(id);
          return { ...entry(id), status: 'stopped', url: null, ...(leftOut ? { leftOut } : {}) };
        }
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
    return [...started.filter((u) => !u.leftOut), ...started.filter((u) => u.leftOut), ...left];
  }

  /** The holder's preview starts again and needs only `keep` from now on. */
  async drop(holder: string, keep: readonly string[] = []): Promise<void> {
    this.noRoom.delete(holder);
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
    for (const holder of this.noRoom.keys()) if (!(await isAlive(holder))) this.noRoom.delete(holder);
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

/**
 * Runs `work` for each of `ids`, up to `parallel` at a time, once it is through with those of `needs`
 * that come before it (projects that use each other do not wait for one another).
 */
async function inOrder(
  ids: readonly string[],
  needs: (id: string) => string[],
  parallel: number,
  work: (id: string) => Promise<void>,
  ended: () => boolean,
): Promise<void> {
  const waiting = [...ids];
  const place = new Map(ids.map((id, i) => [id, i]));
  const done = new Set<string>();
  const going = new Map<string, Promise<void>>();
  const ready = (id: string) =>
    needs(id).every((n) => done.has(n) || (place.get(n) ?? Infinity) > place.get(id)!);
  try {
    while (waiting.length > 0 || going.size > 0) {
      while (!ended() && going.size < parallel) {
        const at = waiting.findIndex(ready);
        if (at === -1) break;
        const id = waiting.splice(at, 1)[0]!;
        going.set(
          id,
          work(id).finally(() => {
            going.delete(id);
            done.add(id);
          }),
        );
      }
      if (going.size === 0) return;
      await Promise.race(going.values());
    }
  } finally {
    await Promise.allSettled(going.values());
  }
}

function split(holder: string): [string, string] {
  const colon = holder.indexOf(':');
  return [holder.slice(0, colon), holder.slice(colon + 1)];
}
