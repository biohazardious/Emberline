import type { Run } from '@emberline/protocol';
import { eq, isNotNull } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { runs, type StoredReminder } from '../db/schema.js';
import { badRequest, conflict } from '../errors.js';
import type { RunService } from './service.js';

const LOOK_EVERY_MS = 10_000;
const FURTHEST_MS = 31 * 24 * 60 * 60_000;

/**
 * "Remind me later": what a run asks of a person rests until a time they picked, then stands with what
 * needs them again and is announced once more. It belongs to that one question: answered, or replaced
 * by another, it is over. It can be answered while it rests.
 */
export class Reminders {
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly db: Db,
    private readonly runs: RunService,
    private readonly log: (message: string, error: unknown) => void = console.error,
  ) {}

  start(): void {
    this.timer = setInterval(() => this.look(), LOOK_EVERY_MS);
    this.timer.unref();
  }

  stop(): void {
    clearInterval(this.timer);
  }

  set(id: string, at: string): Run {
    const run = this.runs.getRun(id);
    const now = Date.now();
    const time = Date.parse(at);
    if (!(time > now && time <= now + FURTHEST_MS)) throw badRequest('Pick a time in the next 31 days.');
    if (!run.attention || (run.status.kind !== 'needs_you' && run.status.reason !== 'reminder'))
      throw conflict('This run asks for nothing any more.', 'nothing_asked');
    if (run.status.reason === 'failed') throw conflict('A failed run has no question.', 'nothing_asked');
    return this.store(id, {
      at: new Date(time).toISOString(),
      occurrence: run.attention.occurrence,
      setAt: new Date(now).toISOString(),
      told: false,
    });
  }

  /** The question stands there again now. */
  remove(id: string): Run {
    return this.store(id, null);
  }

  private store(id: string, reminder: StoredReminder | null): Run {
    this.db.update(runs).set({ reminder }).where(eq(runs.id, id)).run();
    this.runs.republish(id);
    return this.runs.getRun(id);
  }

  /** Announces what is due, once. */
  look(): void {
    try {
      const rows = this.db
        .select({ id: runs.id, reminder: runs.reminder })
        .from(runs)
        .where(isNotNull(runs.reminder))
        .all();
      for (const { id, reminder } of rows) {
        if (!reminder || reminder.told || Date.parse(reminder.at) > Date.now()) continue;
        const run = this.store(id, { ...reminder, told: true });
        if (run.status.kind === 'needs_you' && run.attention?.occurrence === reminder.occurrence)
          this.runs.emit('reminder', run, reminder.at);
      }
    } catch (error) {
      this.log('reminding of a question failed', error);
    }
  }
}
