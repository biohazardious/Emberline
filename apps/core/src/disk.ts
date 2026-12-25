/** The server's disk: how much room it has left, and how to tell that a failure came from a full one. */
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { rm, statfs, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { DiskStatus } from '@emberline/protocol';

/** Below this much free space a volume is reported as degraded. */
export const MIN_FREE_BYTES = 512 * 1024 * 1024;
/** With less than this, saves and starts fail any moment. */
const FULL_BYTES = 32 * 1024 * 1024;

export const DISK_FULL =
  'The disk of the server is full, so this could not be saved. Free some space, then try again.';

const FULL_CODES = new Set(['SQLITE_FULL', 'ENOSPC', 'EDQUOT']);
/** What programs print of it, such as git. Its `remote:` lines tell of the Git server's disk. */
const FULL_WORDS = /^(?!remote:).*(?:no space left on device|disk quota exceeded|database or disk is full)/im;

/** Whether `error`, or what caused it, is a disk without room. */
export function isDiskFull(error: unknown): boolean {
  for (let at = error, depth = 0; at instanceof Error && depth < 5; at = at.cause, depth += 1)
    if (FULL_CODES.has((at as NodeJS.ErrnoException).code ?? '') || FULL_WORDS.test(at.message)) return true;
  return false;
}

/** Why something failed, in words a person can use. */
export const plainReason = (error: unknown): string =>
  isDiskFull(error) ? DISK_FULL : (error as Error).message;

export const freeBytes = (dir: string): Promise<number> => statfs(dir).then((fs) => fs.bavail * fs.bsize);

/**
 * With less than this no new task starts. Above what {@link DiskReserve} gives back, so that tasks do
 * not start on that room.
 */
const HOLD_BYTES = 256 * 1024 * 1024;

/** How much room the volumes Emberline writes to have, and whether new tasks wait for more. */
export class DiskWatch {
  private holding = false;

  constructor(
    private readonly dirs: readonly string[],
    private readonly free: (dir: string) => Promise<number> = freeBytes,
  ) {}

  /** The volume with the least room, when it has too little; null while there is enough. */
  async status(): Promise<DiskStatus | null> {
    const known = (await Promise.all(this.dirs.map((dir) => this.free(dir).catch(() => null)))).filter(
      (free) => free !== null,
    );
    const least = Math.min(...known);
    if (least >= MIN_FREE_BYTES) this.holding = false;
    else if (least < HOLD_BYTES) this.holding = true;
    if (least >= MIN_FREE_BYTES) return null;
    return {
      full: least < FULL_BYTES,
      freeBytes: least,
      startsAtBytes: this.holding ? MIN_FREE_BYTES : null,
    };
  }
}

/** More than {@link FULL_BYTES}, so that giving it up is enough to save again. */
const RESERVE_BYTES = 64 * 1024 * 1024;

/**
 * Room in the data folder that is given up when its disk is full. Without it nobody could sign in, or
 * delete anything to make room, for the database has to write for both.
 */
export class DiskReserve {
  private readonly file: string;
  private timer?: NodeJS.Timeout;
  private checking?: Promise<void>;

  constructor(
    private readonly dir: string,
    private readonly free: () => Promise<number> = () => freeBytes(dir),
  ) {
    this.file = path.join(dir, 'reserve');
  }

  start(everyMs = 30_000): void {
    this.timer = setInterval(() => void this.check(), everyMs);
    this.timer.unref();
  }

  stop(): void {
    clearInterval(this.timer);
  }

  /** Gives the room up when the disk is full, and takes it again once there is enough. */
  check(): Promise<void> {
    this.checking ??= this.look()
      .catch(() => undefined)
      .finally(() => {
        this.checking = undefined;
      });
    return this.checking;
  }

  private async look(): Promise<void> {
    const free = await this.free();
    const kept = existsSync(this.file);
    if (kept && free < FULL_BYTES) await rm(this.file);
    if (kept || free < 2 * MIN_FREE_BYTES) return;
    // Random, for a file system that compresses would keep no room for zeros.
    await writeFile(this.file, randomBytes(RESERVE_BYTES)).catch(() => rm(this.file, { force: true }));
  }
}
