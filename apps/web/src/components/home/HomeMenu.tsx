import type { GarbageCollectRunsResponse, Run } from '@emberline/protocol';
import { useEffect, useState } from 'react';
import { useSearch } from 'wouter';
import { api, errorMessage } from '../../api';
import { keptWorktreesSummary } from '../../gcSummary';
import { useUpdateQuery } from '../../hooks/navigation';
import { toastError, toastInfo } from '../../toast';
import { useFinishing } from '../Finishing';
import { MoreMenu } from '../ui/MoreMenu';
import { t } from '../../i18n';

type Ask = 'clean' | 'stop';

/** Home's two bulk actions. Both ask first, and say what they do and to how many runs. */
export function useHomeMenu(
  runs: readonly Run[],
  projectIds: readonly string[] | null,
  name: string | undefined,
  /** On a phone the bar keeps one row: what is a button on a wide screen is in here. */
  { narrow = false, running = false }: { narrow?: boolean; running?: boolean } = {},
) {
  const [ask, setAsk] = useState<Ask>();
  const [busy, setBusy] = useState(false);
  // `?clean=runs`: the messages about a full disk lead here.
  const asked = new URLSearchParams(useSearch()).get('clean') === 'runs';
  const updateQuery = useUpdateQuery();
  useEffect(() => {
    if (!asked) return;
    setAsk('clean');
    updateQuery({ clean: null });
  }, [asked, updateQuery]);
  const { scheduler, busy: finishBusy, set: setFinishing } = useFinishing();
  const live = runs.filter((r) => !r.endedAt);
  const where = name ? t('in {projectName}', { projectName: name }) : t('in every project');

  const clean = async () => {
    const res = { removedRuns: 0, keptWorktrees: [] as GarbageCollectRunsResponse['keptWorktrees'] };
    for (const projectId of projectIds ?? [undefined]) {
      const of = await api<GarbageCollectRunsResponse>('/api/runs/gc', 'POST', {
        projectId,
        keepRecent: 0,
        includeFailed: true,
        pruneWorktrees: true,
      });
      res.removedRuns += of.removedRuns;
      res.keptWorktrees.push(...of.keptWorktrees);
    }
    const removed =
      res.removedRuns === 1
        ? t('Removed {removedRuns} finished run.', { removedRuns: res.removedRuns })
        : t('Removed {removedRuns} finished runs.', { removedRuns: res.removedRuns });
    toastInfo([removed, keptWorktreesSummary(res)].filter(Boolean).join(' '));
  };
  const stop = async () => {
    const results = await Promise.allSettled(live.map((r) => api(`/api/runs/${r.id}/stop`, 'POST')));
    const failed = results.filter((r) => r.status === 'rejected');
    if (failed.length > 0)
      throw new Error(
        t('{count} of {count2} runs could not be stopped.', { count: failed.length, count2: results.length }),
      );
    toastInfo(
      results.length === 1
        ? t('Stopped {count} run.', { count: results.length })
        : t('Stopped {count} runs.', { count: results.length }),
    );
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
        ariaLabel={t('More actions on Home')}
        compact={narrow}
        items={[
          ...(narrow && running && scheduler && !scheduler.finishing
            ? [
                {
                  id: 'home-finish',
                  label: t('Finish this, then stop'),
                  disabled: finishBusy,
                  onSelect: () => void setFinishing(true),
                },
              ]
            : []),
          { id: 'home-clean', label: t('Clean up finished runs'), onSelect: () => setAsk('clean') },
          {
            id: 'home-stop',
            label: t('Stop all runs'),
            danger: true,
            disabled: live.length === 0,
            onSelect: () => setAsk('stop'),
          },
        ]}
      />
    ),
    confirmation: ask && (
      <div className="banner banner-warn home-confirm" role="alertdialog" aria-label={t('Confirm')}>
        <p>
          {ask === 'clean'
            ? t(
                'Remove all finished and failed runs {where}, with their worktrees? Worktrees with work that is not merged are kept.',
                { where },
              )
            : live.length === 1
              ? t('Stop {count} run {where}? What the agents have written so far stays in their worktrees.', {
                  count: live.length,
                  where,
                })
              : t(
                  'Stop {count} runs {where}? What the agents have written so far stays in their worktrees.',
                  { count: live.length, where },
                )}
        </p>
        <div className="actions">
          <button type="button" className="btn btn-sm danger" disabled={busy} onClick={() => void confirm()}>
            {ask === 'clean' ? t('Clean up') : t('Stop all')}
          </button>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            autoFocus
            disabled={busy}
            onClick={() => setAsk(undefined)}
          >
            {t('Cancel')}
          </button>
        </div>
      </div>
    ),
  };
}
