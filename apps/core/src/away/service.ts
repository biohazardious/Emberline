import { EventEmitter } from 'node:events';
import { type Away, type AwayRemovedRun, type AwayState, awayOutcome, type Run } from '@emberline/protocol';
import { and, gte, isNotNull, lte } from 'drizzle-orm';
import { type Db, getSetting, setSetting } from '../db/index.js';
import { removedRuns } from '../db/schema.js';

/** Nobody did anything in Emberline for this long: the next sign of a person ends an absence. */
export const AWAY_AFTER_MS = 30 * 60_000;
/** The last sign of a person is stored at most this often. */
const STORE_EVERY_MS = 60_000;

export const AWAY_KEY = 'away.state';

interface Stored {
  /** The last sign of a person, on any device (ms). */
  activeAt: number;
  away: Away | null;
}

interface AwayServiceEvents {
  change: [state: AwayState];
}

/** Remembers when a person was last here, on any device, and the absence that Home reports. */
export class AwayService extends EventEmitter<AwayServiceEvents> {
  constructor(
    private readonly db: Db,
    private readonly runs: () => Run[],
    private readonly now: () => number = Date.now,
  ) {
    super();
  }

  state(): AwayState {
    const away = this.load()?.away ?? null;
    const removed = this.removedDuring(away);
    return removed.length > 0 ? { away, removed } : { away };
  }

  /** A person did something in Emberline. */
  active(): void {
    const now = this.now();
    const stored = this.load();
    if (!stored) return this.save({ activeAt: now, away: null });
    const gap = now - stored.activeAt;
    if (gap < AWAY_AFTER_MS) {
      if (gap >= STORE_EVERY_MS) this.save({ ...stored, activeAt: now });
      return;
    }
    // A short look that left the last report standing must not lose it: the new one goes on from there.
    const from = this.unread(stored.away)
      ? (stored.away as Away).from
      : new Date(stored.activeAt).toISOString();
    this.save({ activeAt: now, away: { from, to: new Date(now).toISOString() } });
    this.emit('change', this.state());
  }

  /** A person has read the report; it is gone on every device. */
  dismiss(): AwayState {
    const stored = this.load();
    if (stored?.away) {
      this.save({ ...stored, away: null });
      this.emit('change', this.state());
    }
    return this.state();
  }

  /** A run was removed: the report tells about it from what is left of it. */
  runRemoved(): void {
    const state = this.state();
    if (state.removed) this.emit('change', state);
  }

  /** The news of the absence whose runs the automatic clean-up has removed since. */
  private removedDuring(away: Away | null): AwayRemovedRun[] {
    if (!away) return [];
    const rows = this.db
      .select({ id: removedRuns.runId, outcome: removedRuns.outcome })
      .from(removedRuns)
      .where(
        and(
          isNotNull(removedRuns.outcome),
          gte(removedRuns.outcomeAt, new Date(away.from)),
          lte(removedRuns.outcomeAt, new Date(away.to)),
        ),
      )
      .all();
    return rows.flatMap(({ id, outcome }) => (outcome ? [{ id, outcome }] : []));
  }

  /** Whether an absence still has something to tell. */
  private unread(away: Away | null): boolean {
    return (
      away !== null &&
      (this.removedDuring(away).length > 0 || this.runs().some((run) => awayOutcome(run, away) !== null))
    );
  }

  private load(): Stored | undefined {
    return getSetting<Stored>(this.db, AWAY_KEY);
  }

  private save(state: Stored): void {
    setSetting(this.db, AWAY_KEY, state);
  }
}
