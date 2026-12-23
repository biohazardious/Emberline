import type { RunTimeline } from '@emberline/protocol';
import { and, desc, eq, inArray } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { forgeAccounts, runEvents, runs } from '../db/schema.js';
import { endpointSecrets } from '../endpoints/store.js';
import { notFound } from '../errors.js';
import { providerKeySecrets } from '../factory/settings.js';
import { maskSecrets } from '../secrets/patterns.js';
import { passwordMask, projectPasswords } from '../test-accounts/store.js';
import { providerAdapter } from './providers.js';
import { presentTurns, secretsKeyOf, SessionLogs, stoppedAt, timelineFromHooks } from './timeline.js';

/** The events a hook timeline is made of, and how many of the latest are read. */
const HOOK_EVENT_TYPES = [
  'launching',
  'respawning',
  'resumed',
  'prompt_sent',
  'UserPromptSubmit',
  'PreToolUse',
  'PostToolUse',
  'Stop',
  'StopFailure',
];
const MAX_HOOK_EVENTS = 4_000;

/** What a run's Activity shows (`GET /api/runs/:id/timeline`). */
export class TimelineService {
  private readonly logs: SessionLogs;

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
    const known = this.knownSecrets();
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
        return { source: 'log', logUnreadable: null, ...presentTurns(read, shown) };
      problem = 'problem' in read ? read.problem : 'failed';
    }
    const events = this.hookEvents(id);
    const fromHooks = timelineFromHooks(run, events, { clean });
    // The log is written a moment after the first prompt: until the agent did something or ended its
    // turn, nothing is missing.
    const didSomething =
      events.some((event) => event.type === 'Stop') ||
      fromHooks.turns.some((turn) => turn.steps.length > 0 || turn.answer !== null);
    return {
      source: 'hooks',
      logUnreadable: didSomething ? problem : null,
      ...presentTurns(fromHooks, shown),
    };
  }

  private hookEvents(runId: string) {
    return this.db
      .select({ id: runEvents.id, at: runEvents.ts, type: runEvents.type, payload: runEvents.payload })
      .from(runEvents)
      .where(and(eq(runEvents.runId, runId), inArray(runEvents.type, HOOK_EVENT_TYPES)))
      .orderBy(desc(runEvents.id))
      .limit(MAX_HOOK_EVENTS)
      .all()
      .reverse();
  }

  /** The credentials Emberline itself holds; everything else goes by its shape. */
  private knownSecrets(): string[] {
    const tokens = this.db.select({ token: forgeAccounts.token }).from(forgeAccounts).all();
    return [
      ...providerKeySecrets(this.db),
      ...endpointSecrets(this.db),
      ...tokens.map((t) => t.token),
    ].filter(Boolean);
  }
}
