import { and, desc, eq, inArray } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { runEvents } from '../db/schema.js';

/** The run's newest event of these types. */
export function newestEvent(db: Pick<Db, 'select'>, runId: string, types: readonly string[]) {
  return db
    .select()
    .from(runEvents)
    .where(and(eq(runEvents.runId, runId), inArray(runEvents.type, [...types])))
    .orderBy(desc(runEvents.id))
    .limit(1)
    .get();
}

/** The run's last message, from its newest `Stop`. */
export function lastAgentMessage(db: Pick<Db, 'select'>, runId: string): string | null {
  const payload = newestEvent(db, runId, ['Stop'])?.payload as { last_assistant_message?: unknown } | null;
  const said = payload?.last_assistant_message;
  return typeof said === 'string' && said.trim() ? said : null;
}
