export interface Patience {
  ms: number;
  error: () => Error;
}

/**
 * Serializes async critical sections per key (e.g. one project's main workspace or roadmap file)
 * within this core process. Callers on different keys never wait for each other.
 */
export class KeyedMutex {
  private readonly tails = new Map<string, Promise<unknown>>();

  /** `patience`: how long to wait for the callers before; after that `fn` never runs, and its error is thrown. */
  async run<T>(key: string, fn: () => Promise<T>, patience?: Patience): Promise<T> {
    const previous = this.tails.get(key) ?? Promise.resolve();
    const turn = previous.catch(() => undefined);
    const current = patience ? this.inTime(turn, fn, patience) : turn.then(fn);
    // One that gave up leaves the queue as it was: the next still waits for those before it.
    let before = true;
    const tail = Promise.all([turn.then(() => void (before = false)), current.catch(() => undefined)]).then(
      () => undefined,
    );
    this.tails.set(key, tail);
    // Drop the entry once nobody queued behind us, so the map does not grow per key forever.
    const drop = () => {
      if (this.tails.get(key) === tail) this.tails.delete(key);
    };
    try {
      return await current;
    } finally {
      if (before) void tail.then(drop);
      else drop();
    }
  }

  private async inTime<T>(turn: Promise<unknown>, fn: () => Promise<T>, patience: Patience): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<'late'>((resolve) => {
      timer = setTimeout(() => resolve('late'), patience.ms);
    });
    const first = await Promise.race([turn, late]).finally(() => clearTimeout(timer));
    if (first === 'late') throw patience.error();
    return fn();
  }

  /** True while a critical section for `key` is running or queued. */
  isLocked(key: string): boolean {
    return this.tails.has(key);
  }
}
