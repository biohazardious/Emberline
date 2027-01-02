/** The logs of the runs, read on and not anew by whoever asks next: the usage per task and the monthly costs. */
import { type RunLogRow, RunTurns, type TurnFigure } from './run-turns.js';

/** What was read of a log is let go this long after someone last asked for it. */
const KEEP_MS = 60_000;

interface Kept {
  turns: RunTurns;
  /** The read on its way: two at once would both take the same new lines. */
  last: Promise<unknown>;
  timer?: NodeJS.Timeout;
}

export class RunLogs {
  private readonly kept = new Map<string, Kept>();

  constructor(
    private readonly homeDir: string,
    private readonly keepMs = KEEP_MS,
  ) {}

  /** The figure known as `name`, of the run's turns so far; null when there is no log. */
  async figure<T extends TurnFigure>(
    run: RunLogRow & { id: string },
    name: string,
    make: () => T,
    now = Date.now(),
  ): Promise<T | null> {
    const kept: Kept = this.kept.get(run.id) ?? {
      turns: new RunTurns(this.homeDir),
      last: Promise.resolve(),
    };
    this.kept.set(run.id, kept);
    clearTimeout(kept.timer);
    const read = kept.last.then(async () =>
      (await kept.turns.read(run, now)) ? kept.turns.figure(name, make) : null,
    );
    const settled = read.catch(() => undefined);
    kept.last = settled;
    void settled.then(() => {
      if (kept.last !== settled || this.kept.get(run.id) !== kept) return;
      kept.timer = setTimeout(() => this.forget(run.id), this.keepMs);
      kept.timer.unref();
    });
    return read;
  }

  forget(id: string): void {
    clearTimeout(this.kept.get(id)?.timer);
    this.kept.delete(id);
  }

  clear(): void {
    for (const id of [...this.kept.keys()]) this.forget(id);
  }
}
