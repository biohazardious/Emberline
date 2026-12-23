import type { Run, SyncWorktreeResponse } from '@emberline/protocol';
import { api, errorMessage } from './api';
import { checkLeftFiles, reviewBlockedCount, type Unmergeable, unmergeable } from './reviewComments';
import { type SyncWorktreeOutcome, syncWorktreeOutcome } from './syncResolution';
import { t } from './i18n';

/** What came of asking to merge a run's branch into main. */
export type MergeOutcome =
  | SyncWorktreeOutcome
  /** Blocking comments are open; `force` merges past them. */
  | { kind: 'blocked'; count: number }
  /** A check of the app changed files nobody asked for; `acceptFiles` merges them. */
  | { kind: 'left_files'; files: string[] }
  /** The work can't be merged at all. */
  | { kind: 'unmergeable'; why: Unmergeable };

/** What a person said yes to after a first refusal. */
export interface MergeConsent {
  force?: boolean;
  acceptFiles?: boolean;
}

/** Merges a run's branch into main. Every refusal is an outcome, so callers have nothing to catch. */
export async function mergeRun(
  run: Pick<Run, 'id' | 'projectId'>,
  { force, acceptFiles }: MergeConsent = {},
): Promise<MergeOutcome> {
  try {
    return syncWorktreeOutcome(
      await api<SyncWorktreeResponse>(`/api/projects/${run.projectId}/sync-worktree`, 'POST', {
        runId: run.id,
        ...(force ? { force: true } : {}),
        ...(acceptFiles ? { acceptFiles: true } : {}),
      }),
    );
  } catch (e) {
    const count = reviewBlockedCount(e);
    if (count !== null) return { kind: 'blocked', count };
    const files = checkLeftFiles(e);
    if (files) return { kind: 'left_files', files };
    const why = unmergeable(e);
    return why
      ? { kind: 'unmergeable', why }
      : { kind: 'error', text: t('Not merged: {error}', { error: errorMessage(e) }) };
  }
}
