/** API contract: what happened while nobody was using Emberline. */
import { z } from 'zod';
import type { Run } from './runs.js';

/** A time without anyone at Emberline: from the last sign of a person until one came back (ISO times). */
export const Away = z.object({ from: z.string(), to: z.string() });
export type Away = z.infer<typeof Away>;

export const AWAY_OUTCOMES = ['merged', 'failed', 'needs_you', 'ready'] as const;
export type AwayOutcome = (typeof AWAY_OUTCOMES)[number];

/** A run with news from the absence that the automatic clean-up has removed since. */
export const AwayRemovedRun = z.object({ id: z.string(), outcome: z.enum(['merged', 'failed']) });
export type AwayRemovedRun = z.infer<typeof AwayRemovedRun>;
export type RemovedOutcome = AwayRemovedRun['outcome'];

/** The absence to report, or null when there was none or a person dismissed it. */
export const AwayState = z.object({
  away: Away.nullable(),
  /** Absent when there are none. */
  removed: z.array(AwayRemovedRun).optional(),
});
export type AwayState = z.infer<typeof AwayState>;

/**
 * What became of a run during the absence that is still news: it was merged by itself, failed, or
 * waits for a person. Null for everything else, such as a question answered since.
 */
export function awayOutcome(run: Pick<Run, 'status'>, away: Away): AwayOutcome | null {
  const { kind, reason, since } = run.status;
  const at = Date.parse(since);
  if (at < Date.parse(away.from) || at > Date.parse(away.to)) return null;
  if (reason === 'merged_automatically') return 'merged';
  if (reason === 'failed' || reason === 'failed_earlier') return 'failed';
  return kind === 'needs_you' || kind === 'ready' ? kind : null;
}
