/**
 * API contract: can this run be merged, and if not, why? Core decides it (review/merge-check.ts), so
 * the run page, the Tasks board and the merge itself never disagree.
 */
import { z } from 'zod';
import { MergeUndoAction } from './git.js';

export const MergeCheckState = z.enum([
  /** Nothing stands in the way. */
  'ready',
  /** The agent or the checks are not finished, or it waits for a person. */
  'active',
  /** Something has to be settled first. */
  'blocked',
  /** The run changed nothing: there is nothing to merge. */
  'empty',
  /** Its work is in main and nothing is left over. */
  'merged',
]);
export type MergeCheckState = z.infer<typeof MergeCheckState>;

export const MergeReasonCode = z.enum([
  'running',
  'question',
  'waiting',
  'checks_running',
  'no_repository',
  'worktree_missing',
  'set_aside',
  'undone',
  'conflict',
  'comments',
  'carried_comments',
  'secret',
  'held',
  'failed',
  'stopped',
  'compare',
  'not_kept',
]);
export type MergeReasonCode = z.infer<typeof MergeReasonCode>;

export const MergeReason = z.object({
  code: MergeReasonCode,
  /** One sentence for a person. */
  text: z.string(),
  /** The conflicting files. */
  files: z.array(z.string()).optional(),
  /** Another run this is about: the one whose comments still count. */
  runId: z.string().nullable().optional(),
});
export type MergeReason = z.infer<typeof MergeReason>;

export const MergeCheckResult = z.object({
  id: z.enum(['build', 'secrets', 'hygiene', 'critic', 'conflicts']),
  /** `off`: switched off or nothing to check; `pending`: not run on this turn's work yet. */
  state: z.enum(['passed', 'failed', 'off', 'pending']),
  /** What it found, in one line. */
  summary: z.string(),
  /** The end of a failed check's output. */
  output: z.string().nullable(),
  /** What to ask the agent so it fixes a failed check; null when there is nothing to ask. */
  fixPrompt: z.string().nullable(),
});
export type MergeCheckResult = z.infer<typeof MergeCheckResult>;

export const RunMergeCheck = z.object({
  runId: z.string(),
  state: MergeCheckState,
  /** The branch it merges into. */
  target: z.string(),
  /** Why not, the most important first; empty for ready and merged. */
  reasons: z.array(MergeReason),
  /** A person may merge past every reason ("Merge anyway"). */
  canForce: z.boolean(),
  checks: z.array(MergeCheckResult),
  /** Its work is in the target and can be taken out again, or was taken out and can be put back. */
  undo: MergeUndoAction.nullable().default(null),
  /** When the person last asked for changes on this branch; null before the first time. */
  reviewedAt: z.string().nullable(),
});
export type RunMergeCheck = z.infer<typeof RunMergeCheck>;
