import type { GarbageCollectRunsResponse, Run, RunEvent } from '@emberline/protocol';
import { t } from './i18n';

/**
 * What garbage collection left behind, in sentences: worktrees it kept so no work is lost, and runs
 * it left for the next clean-up because a prune of their worktree was running. Null when neither.
 */
export function keptWorktreesSummary(res: Pick<GarbageCollectRunsResponse, 'keptWorktrees'>): string | null {
  const pruning = res.keptWorktrees.filter((k) => k.reason === 'prune_running').length;
  const kept = res.keptWorktrees.filter((k) => k.reason !== 'prune_running');
  const count = (reason: string) => kept.filter((k) => k.reason === reason).length;
  const parts = (
    [
      [count('uncommitted_changes'), t('uncommitted changes')],
      [
        count('unmerged_commits'),
        t('commits not in the branch Emberline merges into (the one checked out in the project)'),
      ],
      [count('in_review'), t('a ticket still in review')],
      [count('archive_pending'), t('build outputs not archived in time (run the clean-up again)')],
      [count('archive_failed'), t('build outputs that could not be saved first (tried again for a day)')],
      [
        count('archive_no_room'),
        t('build outputs there was no room to save (free up space, or raise the quota in Settings)'),
      ],
      [count('prune_failed'), t('a folder that could not be deleted (tried again at the next clean-up)')],
      [count('teardown_running'), t('its worktree.yml teardown still running (pruned when it ends)')],
    ] as const
  )
    .filter(([n]) => n)
    .map(([n, why]) => t('{n} with {why}', { n, why }));
  const sentences = [
    kept.length > 0
      ? kept.length === 1
        ? t('Kept {count} worktree so no work is lost: {parts}.', {
            count: kept.length,
            parts: parts.join(', '),
          })
        : t('Kept {count} worktrees so no work is lost: {parts}.', {
            count: kept.length,
            parts: parts.join(', '),
          })
      : null,
    pruning > 0
      ? pruning === 1
        ? t('Left {pruning} run for the next clean-up: its worktree was being pruned.', { pruning })
        : t('Left {pruning} runs for the next clean-up: their worktrees were being pruned.', { pruning })
      : null,
  ].filter((s): s is string => s !== null);
  return sentences.length > 0 ? sentences.join(' ') : null;
}

export const PRUNE_PENDING_TEXT = t('Teardown is running; the worktree is removed when it ends.');
export const PRUNE_FAILED_TEXT = t(
  'The teardown ended, but the worktree could not be removed. Prune it again.',
);

/** A run's Prune that goes on in the background: its outcome is the first outcome event after `since`. */
export interface PrunePending {
  runId: string;
  /** The run's newest event id when the prune began (null: not told, from an older core). */
  since: number | null;
}

const PRUNE_OUTCOMES = new Set(['worktree_pruned', 'worktree_prune_failed']);

/**
 * The note after a run's Prune whose worktree.yml teardown outlasted the request: shown until that
 * prune's outcome (the newest `worktree_pruned` or `worktree_prune_failed` event after `since`) is known or
 * the run is gone, and while the runs or its events are not known yet. A failed prune says so,
 * whatever happens on the run after it. The run's latest event is no stand-in: it may be an earlier
 * prune's outcome, or one that a later event replaced.
 */
export function prunePendingNote(
  pending: PrunePending | undefined,
  runs: readonly Pick<Run, 'id'>[] | undefined,
  events?: readonly Pick<RunEvent, 'id' | 'type'>[],
): { text: string; failed: boolean } | null {
  if (!pending) return null;
  const run = runs?.find((r) => r.id === pending.runId);
  if (runs && !run) return null;
  const outcome = events
    ?.filter((e) => PRUNE_OUTCOMES.has(e.type) && (pending.since === null || e.id > pending.since))
    .at(-1)?.type;
  if (outcome === 'worktree_pruned') return null;
  if (outcome === 'worktree_prune_failed') return { text: PRUNE_FAILED_TEXT, failed: true };
  return { text: PRUNE_PENDING_TEXT, failed: false };
}
