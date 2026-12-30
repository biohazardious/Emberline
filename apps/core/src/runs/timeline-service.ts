import type { RunTimeline } from '@emberline/protocol';
import { and, desc, eq, gt, inArray } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { runEvents, runPoints, runs } from '../db/schema.js';
import { notFound } from '../errors.js';
import { knownSecrets } from '../secrets/known.js';
import { maskSecrets } from '../secrets/patterns.js';
import { passwordMask, projectPasswords } from '../test-accounts/store.js';
import { branchKind, canBranch } from './branching.js';
import { providerAdapter } from './providers.js';
import {
  type HookEvent,
  presentTurns,
  secretsKeyOf,
  SessionLogs,
  stoppedAt,
  timelineFromHooks,
} from './timeline.js';

/** The events a hook timeline is made of, and how many of the latest are read. */
const HOOK_EVENT_TYPES = [
  'launching',
  'respawning',
  'resumed',
  'prompt_sent',
  'UserPromptSubmit',
  'PreToolUse',
  'PostToolUse',
  'AgentMessage',
  'Stop',
  'StopFailure',
];
const MAX_HOOK_EVENTS = 4_000;
/** Runs at work whose events are kept between two reads. */
const MAX_OPEN_HOOKS = 4;
/** Masked texts kept of one run; past that it starts over. */
const MAX_CLEANED = 10_000;

interface OpenHooks {
  secretsKey: string;
  events: HookEvent[];
  clean: (text: string) => string;
}

/** `clean`, which does a text it has done already only once. */
function remembering(clean: (text: string) => string): (text: string) => string {
  const done = new Map<string, string>();
  return (text) => {
    let cleaned = done.get(text);
    if (cleaned === undefined) {
      cleaned = clean(text);
      if (done.size >= MAX_CLEANED) done.clear();
      done.set(text, cleaned);
    }
    return cleaned;
  };
}

/** What a run's Activity shows (`GET /api/runs/:id/timeline`). */
export class TimelineService {
  private readonly logs: SessionLogs;
  private readonly hooks = new Map<string, OpenHooks>();

  constructor(
    private readonly db: Db,
    transcriptsDir: string,
  ) {
    this.logs = new SessionLogs(transcriptsDir);
  }

  async get(id: string): Promise<RunTimeline> {
    const run = this.db.select().from(runs).where(eq(runs.id, id)).get();
    if (!run) throw notFound('no such run');
    const passwords = projectPasswords(this.db, run.projectId);
    const maskPasswords = passwordMask(passwords);
    const known = knownSecrets(this.db);
    const clean = (text: string) => maskSecrets(maskPasswords(text), known);
    const secrets = [...known, ...passwords];
    const shown = {
      worktree: run.worktreePath,
      stoppedAt: stoppedAt(run),
    };
    const format = providerAdapter(run.agent).timeline;
    let problem: RunTimeline['logUnreadable'] = null;
    if (format) {
      const read = run.transcriptPath
        ? await this.logs.read(run.transcriptPath, format, { clean, secretsKey: secretsKeyOf(secrets) })
        : ({ problem: 'missing' } as const);
      if (!('problem' in read) && read.turns.length > 0)
        return this.withPoints(run, { source: 'log', logUnreadable: null, ...presentTurns(read, shown) });
      problem = 'problem' in read ? read.problem : 'failed';
    }
    const { events, clean: cleanOnce } = this.hookEvents(run, clean, secretsKeyOf(secrets));
    const fromHooks = timelineFromHooks(run, events, { clean: cleanOnce });
    // The log is written a moment after the first prompt: until the agent did something or ended its
    // turn, nothing is missing.
    const didSomething =
      events.some((event) => event.type === 'Stop') ||
      fromHooks.turns.some((turn) => turn.steps.length > 0 || turn.answer !== null);
    return this.withPoints(run, {
      source: 'hooks',
      logUnreadable: didSomething ? problem : null,
      ...presentTurns(fromHooks, shown),
    });
  }

  /** Tells for each turn the point a branch can start from: the files saved last before the next one began. */
  private withPoints(run: typeof runs.$inferSelect, timeline: Omit<RunTimeline, 'branch'>): RunTimeline {
    const branch = branchKind(run.agent);
    // Going back needs the log itself; the hooks do not have the conversation.
    if (!canBranch(this.db, run) || (branch === 'conversation' && timeline.source !== 'log'))
      return { ...timeline, branch };
    const points = this.db.select().from(runPoints).where(eq(runPoints.runId, run.id)).all();
    const idle = run.state === 'done' || run.state === 'waiting_input' || run.endedAt !== null;
    const turns = timeline.turns.map((turn, i) => {
      // Some command lines do not say what the agent answered; its files are saved all the same.
      const ended = turn.answer || (branch === 'summary' && !turn.error);
      if (!turn.endedAt || !ended || !turn.startedAt) return turn;
      const from = Date.parse(turn.startedAt);
      const next = timeline.turns[i + 1];
      const to = next?.startedAt ? Date.parse(next.startedAt) : Infinity;
      const saved = points.findLast((p) => p.at.getTime() >= from && p.at.getTime() < to);
      return { ...turn, point: saved?.id ?? (!next && idle ? ('latest' as const) : null) };
    });
    return { ...timeline, turns, branch };
  }

  /**
   * The run's latest hook events. While it works its page asks every few seconds, so what was read and
   * masked is kept, and only what came since is read.
   */
  private hookEvents(
    run: typeof runs.$inferSelect,
    clean: (text: string) => string,
    secretsKey: string,
  ): Pick<OpenHooks, 'events' | 'clean'> {
    const before = this.hooks.get(run.id);
    const known = before?.secretsKey === secretsKey ? before : undefined;
    const newer = this.db
      .select({ id: runEvents.id, at: runEvents.ts, type: runEvents.type, payload: runEvents.payload })
      .from(runEvents)
      .where(
        and(
          eq(runEvents.runId, run.id),
          inArray(runEvents.type, HOOK_EVENT_TYPES),
          known && gt(runEvents.id, known.events.at(-1)?.id ?? 0),
        ),
      )
      .orderBy(desc(runEvents.id))
      .limit(MAX_HOOK_EVENTS)
      .all()
      .reverse();
    const read: OpenHooks = {
      secretsKey,
      events: [...(known?.events ?? []), ...newer].slice(-MAX_HOOK_EVENTS),
      clean: known?.clean ?? remembering(clean),
    };
    this.hooks.delete(run.id);
    // An ended run is read once; the retention may remove its events later.
    if (run.endedAt === null) this.hooks.set(run.id, read);
    for (const oldest of this.hooks.keys()) {
      if (this.hooks.size <= MAX_OPEN_HOOKS) break;
      this.hooks.delete(oldest);
    }
    return read;
  }

  /** The credentials Emberline itself holds; everything else goes by its shape. */
}
