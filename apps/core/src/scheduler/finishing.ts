/**
 * "Finish this, then stop": what works goes on to its end and nothing new starts, so that the server
 * can be updated or restarted. Stored, so that a restart in between does not start the queue.
 */
import { eq } from 'drizzle-orm';
import { type Db, getSetting, setSetting } from '../db/index.js';
import { settings } from '../db/schema.js';

const FINISHING_KEY = 'scheduler.finishing';

export interface Finishing {
  since: string;
  /** When the last agent was done; null while one works. */
  quietAt: string | null;
}

export const readFinishing = (db: Db): Finishing | null => getSetting<Finishing>(db, FINISHING_KEY) ?? null;

/** Null: tasks start as usual again. */
export function writeFinishing(db: Db, value: Finishing | null): void {
  if (value) setSetting(db, FINISHING_KEY, value);
  else db.delete(settings).where(eq(settings.key, FINISHING_KEY)).run();
}
