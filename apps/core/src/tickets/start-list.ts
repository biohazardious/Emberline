/**
 * Tasks a person told to start together. As many work at a time as the project allows; the others wait
 * here for their turn, also over a restart. Nothing else in the project starts because of it. Tasks whose
 * last blocker is done wait here as well, where the project does not start ready tasks by itself.
 */
import { and, eq, inArray } from 'drizzle-orm';
import { type Db, getSetting, setSetting } from '../db/index.js';
import { tickets } from '../db/schema.js';

/** Setting: the tasks of each project that were started together. */
export const START_LISTS_KEY = 'factory.startLists';
/** Looks again at what nothing tells of, such as the end of a day's limit. */
const AGAIN_MS = 60_000;
const LONGEST_WAIT_MS = 60 * 60_000;

interface List {
  waiting: string[];
  /** Until their work is merged. */
  begun: string[];
  /** Those of `waiting` that no person told to start: they only lost their last blocker. */
  freed?: string[];
  /** An agent has to be signed in first. */
  signIn?: boolean;
}

export class StartList {
  /** Runs that failed since one came through, by project. */
  private readonly failed = new Map<string, number>();
  /** What is being started, by project. */
  private readonly starting = new Map<string, Set<string>>();
  /** Tasks whose start failed for no reason of their own that is known, and when to try again. */
  private readonly later = new Map<string, { times: number; at: number }>();
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly db: Db,
    /** Starts of these tasks what can start now; one that leaves the set meanwhile is not started. */
    private readonly dispatch: (projectId: string, ids: ReadonlySet<string>) => Promise<unknown>,
    /** Whether tasks may start that no person told to. */
    private readonly mayStartFreed: () => boolean = () => true,
  ) {}

  private lists(): Record<string, List> {
    return getSetting<Record<string, List>>(this.db, START_LISTS_KEY) ?? {};
  }

  /** The list as it is now: a task that a person took back or that is done is not on it any more. */
  private list(projectId: string): List {
    const {
      waiting,
      begun,
      freed = [],
      signIn,
    }: List = this.lists()[projectId] ?? { waiting: [], begun: [] };
    if (waiting.length + begun.length === 0) return { waiting, begun };
    const status = new Map(
      this.db
        .select({ id: tickets.id, status: tickets.status })
        .from(tickets)
        .where(and(eq(tickets.projectId, projectId), inArray(tickets.id, [...waiting, ...begun])))
        .all()
        .map((row) => [row.id, row.status]),
    );
    const atWork = (id: string) => status.get(id) === 'in_progress' || status.get(id) === 'review';
    const stillFreed = freed.filter((id) => status.get(id) === 'ready');
    return {
      waiting: waiting.filter((id) => status.get(id) === 'ready'),
      begun: [...begun, ...waiting.filter((id) => !freed.includes(id))].filter(atWork),
      ...(stillFreed.length > 0 ? { freed: stillFreed } : {}),
      ...(signIn ? { signIn } : {}),
    };
  }

  private save(projectId: string, list: List): void {
    const { [projectId]: _, ...others } = this.lists();
    const over = list.waiting.length + list.begun.length === 0;
    setSetting(this.db, START_LISTS_KEY, over ? others : { ...others, [projectId]: list });
  }

  private waitingAnywhere(): string[] {
    return Object.entries(this.lists()).flatMap(([id, { waiting, signIn }]) =>
      waiting.length > 0 && !signIn ? [id] : [],
    );
  }

  waiting(projectId: string): string[] {
    return this.list(projectId).waiting;
  }

  has(projectId: string, id: string): boolean {
    const { waiting, begun } = this.list(projectId);
    return begun.includes(id) || waiting.includes(id);
  }

  /** These tasks are ready to start. */
  add(projectId: string, ids: readonly string[]): void {
    this.failed.delete(projectId);
    for (const id of ids) this.later.delete(id);
    const { waiting, begun, freed = [] } = this.list(projectId);
    this.save(projectId, {
      waiting: [...new Set([...waiting, ...ids])],
      begun,
      freed: freed.filter((id) => !ids.includes(id)),
    });
    this.watch();
  }

  /** These tasks lost their last blocker. */
  addFreed(projectId: string, ids: readonly string[]): void {
    const list = this.list(projectId);
    const added = ids.filter((id) => !list.waiting.includes(id));
    if (added.length === 0) return;
    this.save(projectId, {
      ...list,
      waiting: [...list.waiting, ...added],
      freed: [...(list.freed ?? []), ...added],
    });
    this.watch();
  }

  remove(projectId: string, ids: readonly string[]): void {
    for (const id of ids) this.starting.get(projectId)?.delete(id);
    const list = this.list(projectId);
    this.save(projectId, { ...list, waiting: list.waiting.filter((id) => !ids.includes(id)) });
  }

  /** The start of this task failed: it stays on the list, and the others go first from now on. */
  putOff(id: string): void {
    const times = (this.later.get(id)?.times ?? 0) + 1;
    this.later.set(id, { times, at: Date.now() + Math.min(AGAIN_MS * 2 ** (times - 1), LONGEST_WAIT_MS) });
  }

  /** Starts what fits now. A start that fails unexpectedly is thrown; what is on the list stays on it. */
  async goOn(projectId: string): Promise<void> {
    if (!this.lists()[projectId]) return;
    const before = this.list(projectId);
    this.save(projectId, before);
    if (before.waiting.length === 0 || before.signIn) return;
    const now = Date.now();
    const held = this.mayStartFreed() ? [] : (before.freed ?? []);
    const starting = new Set(
      before.waiting.filter((id) => (this.later.get(id)?.at ?? 0) <= now && !held.includes(id)),
    );
    if (starting.size === 0) return;
    this.starting.set(projectId, starting);
    try {
      await this.dispatch(projectId, starting);
    } finally {
      if (this.starting.get(projectId) === starting) this.starting.delete(projectId);
    }
    this.save(projectId, this.list(projectId));
  }

  /**
   * A task's agent failed. Where that looks systematic the list ends, rather than failing all of it: the
   * tasks stay on the board, and the person can start them again. Without a sign-in it only pauses.
   */
  runFailed(projectId: string, why: { neverWorked: boolean; signIn: boolean }): void {
    if (why.signIn) {
      if (!this.lists()[projectId]) return;
      this.starting.get(projectId)?.clear();
      this.save(projectId, { ...this.list(projectId), signIn: true });
      return;
    }
    const inARow = (this.failed.get(projectId) ?? 0) + 1;
    this.failed.set(projectId, inARow);
    if (why.neverWorked || inARow >= 2) this.remove(projectId, this.waiting(projectId));
  }

  cameThrough(projectId: string): void {
    this.failed.delete(projectId);
  }

  /** An agent is signed in again: the lists that wait for it go on. */
  signedIn(): void {
    for (const [projectId, { signIn }] of Object.entries(this.lists())) {
      if (!signIn) continue;
      this.add(projectId, []);
      void this.goOn(projectId).catch(() => undefined);
    }
  }

  resume(): void {
    for (const projectId of this.waitingAnywhere()) void this.goOn(projectId).catch(() => undefined);
    this.watch();
  }

  private watch(): void {
    if (this.timer || this.waitingAnywhere().length === 0) return;
    this.timer = setInterval(() => {
      const waiting = this.waitingAnywhere();
      if (waiting.length === 0) this.dispose();
      for (const projectId of waiting) void this.goOn(projectId).catch(() => undefined);
    }, AGAIN_MS);
    this.timer.unref();
  }

  dispose(): void {
    clearInterval(this.timer);
    this.timer = undefined;
  }
}
