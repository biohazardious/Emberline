import { EventEmitter } from 'node:events';
import { type Away, type AwayState, awayOutcome, type Run } from '@emberline/protocol';
import { type Db, getSetting, setSetting } from '../db/index.js';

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
    return { away: this.load()?.away ?? null };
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

  /** Whether an absence still has something to tell. */
  private unread(away: Away | null): boolean {
    return away !== null && this.runs().some((run) => awayOutcome(run, away) !== null);
  }

  private load(): Stored | undefined {
    return getSetting<Stored>(this.db, AWAY_KEY);
  }

  private save(state: Stored): void {
    setSetting(this.db, AWAY_KEY, state);
  }
}
