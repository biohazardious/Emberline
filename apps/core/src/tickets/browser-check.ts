/** What a check of the app in the browser may do with its files. */
import { isBrowserCheck, type Run } from '@emberline/protocol';
import { and, inArray } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { runEvents } from '../db/schema.js';
import { handoffChain } from '../runs/hold-outcome.js';

/** A person asked the agent to fix what its check found, while the check had changed nothing yet. */
export const CHECK_FIX_REQUESTED = 'check_fix_requested';
/** A person was shown the files a check changed, and asked to merge them. */
export const CHECK_FILES_ACCEPTED = 'check_files_accepted';

/**
 * Whether files this run changed are nobody's wish: it checks the app, and no one asked it, or a run it
 * took over from, for a fix or said yes to the files.
 */
export function checkMustNotChange(db: Db, run: Run): boolean {
  if (!isBrowserCheck(run)) return false;
  const asked = db
    .select({ id: runEvents.id })
    .from(runEvents)
    .where(
      and(
        inArray(runEvents.runId, [run.id, ...handoffChain(db, run.id)]),
        inArray(runEvents.type, [CHECK_FIX_REQUESTED, CHECK_FILES_ACCEPTED]),
      ),
    )
    .limit(1)
    .get();
  return !asked;
}
