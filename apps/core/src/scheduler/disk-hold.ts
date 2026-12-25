/**
 * New tasks wait while the server's disk is almost full: each needs room for its files and for what its
 * agent builds. In memory, for the next look at the disk tells it again.
 */
import type { Db } from '../db/index.js';
import { waitsAfterCutOff } from '../runs/cut-off.js';

const held = new WeakSet<Db>();

/** Returns whether that changed anything. */
export function holdForDisk(db: Db, hold: boolean): boolean {
  if (hold === held.has(db)) return false;
  if (hold) held.add(db);
  else held.delete(db);
  return true;
}

export const newTasksWaitForDisk = (db: Db): boolean => held.has(db);

/** Whether this run waits for room. Work that began before, and was cut off or handed over, goes on. */
export const waitsForDisk = (
  db: Db,
  run: { id: string; state: string; predecessorRunId: string | null },
): boolean =>
  held.has(db) && run.state === 'queued' && !run.predecessorRunId && !waitsAfterCutOff(db, run.id);
