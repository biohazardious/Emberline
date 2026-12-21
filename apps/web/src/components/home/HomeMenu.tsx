import type { GarbageCollectRunsResponse, Run } from '@emberline/protocol';
import { useState } from 'react';
import { api, errorMessage } from '../../api';
import { keptWorktreesSummary } from '../../gcSummary';
import { toastError, toastInfo } from '../../toast';
import { MoreMenu } from '../ui/MoreMenu';

type Ask = 'clean' | 'stop';

/** Home's two bulk actions. Both ask first, and say what they do and to how many runs. */
export function useHomeMenu(runs: readonly Run[], projectId: string | null, projectName: string | undefined) {
  const [ask, setAsk] = useState<Ask>();
  const [busy, setBusy] = useState(false);
  const live = runs.filter((r) => !r.endedAt);
  const where = projectName ? `in ${projectName}` : 'in every project';

  const clean = async () => {
    const res = await api<GarbageCollectRunsResponse>('/api/runs/gc', 'POST', {
      projectId: projectId ?? undefined,
      keepRecent: 0,
      includeFailed: true,
      pruneWorktrees: true,
    });
    const removed = `Removed ${res.removedRuns} finished run${res.removedRuns === 1 ? '' : 's'}.`;
    toastInfo([removed, keptWorktreesSummary(res)].filter(Boolean).join(' '));
  };
  const stop = async () => {
    const results = await Promise.allSettled(live.map((r) => api(`/api/runs/${r.id}/stop`, 'POST')));
    const failed = results.filter((r) => r.status === 'rejected');
    if (failed.length > 0)
      throw new Error(`${failed.length} of ${results.length} runs could not be stopped.`);
    toastInfo(`Stopped ${results.length} run${results.length === 1 ? '' : 's'}.`);
  };
  const confirm = async () => {
    setBusy(true);
    try {
      await (ask === 'clean' ? clean() : stop());
    } catch (e) {
      toastError(errorMessage(e));
    } finally {
      setBusy(false);
      setAsk(undefined);
    }
  };

  return {
    menu: (
      <MoreMenu
        ariaLabel="More actions on Home"
        items={[
          { id: 'home-clean', label: 'Clean up finished runs', onSelect: () => setAsk('clean') },
          {
            id: 'home-stop',
            label: 'Stop all runs',
            danger: true,
            disabled: live.length === 0,
            onSelect: () => setAsk('stop'),
          },
        ]}
      />
    ),
    confirmation: ask && (
      <div className="banner banner-warn home-confirm" role="alertdialog" aria-label="Confirm">
        <p>
          {ask === 'clean'
            ? `Remove all finished and failed runs ${where}, with their worktrees? Worktrees with work that is not merged are kept.`
            : `Stop ${live.length} run${live.length === 1 ? '' : 's'} ${where}? What the agents have written so far stays in their worktrees.`}
        </p>
        <div className="actions">
          <button type="button" className="btn btn-sm danger" disabled={busy} onClick={() => void confirm()}>
            {ask === 'clean' ? 'Clean up' : 'Stop all'}
          </button>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            autoFocus
            disabled={busy}
            onClick={() => setAsk(undefined)}
          >
            Cancel
          </button>
        </div>
      </div>
    ),
  };
}
