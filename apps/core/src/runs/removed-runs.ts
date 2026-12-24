/**
 * What is kept of a run that is removed. Finished runs are cleaned up beyond the newest few of each
 * project, while the project summary, usage by day, the daily run limit and the away report look back
 * further than that.
 */
import { awayOutcome, type Run, type RunTelemetry } from '@emberline/protocol';
import { eq } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { removedRuns, runs } from '../db/schema.js';
import { MERGE_NOTES, MERGE_UNDO_NOTES } from '../factory/post-merge.js';
import { lastAgentMessage, newestEvent } from './newest-event.js';

export const SUMMARY_MERGE_NOTES: readonly string[] = [...MERGE_NOTES, ...MERGE_UNDO_NOTES];
/** Longer than any reader shows. */
const LAST_MESSAGE_MAX = 500;

/** Its news for the away report: work that waits for a person is never cleaned up. */
function newsOf({ status }: Pick<Run, 'status'>): { outcome: 'merged' | 'failed'; outcomeAt: Date } | null {
  const outcome = awayOutcome({ status }, { from: status.since, to: status.since });
  return outcome === 'merged' || outcome === 'failed' ? { outcome, outcomeAt: new Date(status.since) } : null;
}

/** Deletes the run and keeps what is still told about it. `news`: also tell the away report. */
export function deleteRunRow(
  db: Db,
  run: Pick<Run, 'id' | 'status'>,
  telemetry: RunTelemetry,
  { news }: { news: boolean },
): void {
  db.transaction((tx) => {
    const row = tx.select().from(runs).where(eq(runs.id, run.id)).get();
    if (!row) return;
    const given = newestEvent(tx, run.id, ['project_summary'])?.payload as
      { length?: number } | null | undefined;
    const merge = newestEvent(tx, run.id, SUMMARY_MERGE_NOTES);
    tx.insert(removedRuns)
      .values({
        runId: row.id,
        projectId: row.projectId,
        ticketId: row.ticketId,
        agent: row.agent,
        persona: row.persona,
        state: row.state,
        predecessorRunId: row.predecessorRunId,
        createdAt: row.createdAt,
        inputTokens: telemetry.inputTokens,
        outputTokens: telemetry.outputTokens,
        cachedTokens: telemetry.cachedTokens,
        toolCalls: telemetry.toolCalls,
        durationSec: telemetry.durationSec,
        isEstimated: telemetry.isEstimated,
        summaryLength: given === undefined ? null : (given?.length ?? 0),
        mergeNote: merge?.type,
        mergeNoteAt: merge?.ts,
        lastMessage: lastAgentMessage(tx, run.id)?.slice(0, LAST_MESSAGE_MAX),
        ...(news ? newsOf(run) : null),
      })
      .onConflictDoNothing()
      .run();
    tx.delete(runs).where(eq(runs.id, run.id)).run();
  });
}
