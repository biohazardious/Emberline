import type { Run, SyncWorktreeResponse } from '@emberline/protocol';
import { api, errorMessage } from './api';
import { reviewBlockedCount, type Unmergeable, unmergeable } from './reviewComments';
import { type SyncWorktreeOutcome, syncWorktreeOutcome } from './syncResolution';
import { t } from './i18n';

/** What came of asking to merge a run's branch into main. */
export type MergeOutcome =
  | SyncWorktreeOutcome
  /** Blocking comments are open; `force` merges past them. */
  | { kind: 'blocked'; count: number }
  /** The work can't be merged at all. */
  | { kind: 'unmergeable'; why: Unmergeable };

/** Merges a run's branch into main. Every refusal is an outcome, so callers have nothing to catch. */
export async function mergeRun(run: Pick<Run, 'id' | 'projectId'>, force = false): Promise<MergeOutcome> {
  try {
    return syncWorktreeOutcome(
      await api<SyncWorktreeResponse>(`/api/projects/${run.projectId}/sync-worktree`, 'POST', {
        runId: run.id,
        ...(force ? { force: true } : {}),
      }),
    );
  } catch (e) {
    const count = reviewBlockedCount(e);
    if (count !== null) return { kind: 'blocked', count };
    const why = unmergeable(e);
    return why
      ? { kind: 'unmergeable', why }
      : { kind: 'error', text: t('Not merged: {error}', { error: errorMessage(e) }) };
  }
}
