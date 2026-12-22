import type { PruneWorktreeResponse, Run, RunDetail } from '@emberline/protocol';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useEffect, useState } from 'react';
import { api, ApiRequestError, errorMessage } from '../../api';
import { type PrunePending, prunePendingNote } from '../../gcSummary';
import { liveKeys } from '../../hooks/liveData';
import type { MoreMenuItem } from '../ui/MoreMenu';
import { t } from '../../i18n';

/**
 * Taking a finished run apart: its worktree, or the whole run. A worktree with work that is not
 * merged is only removed after a second yes; its teardown may go on in the background, so the note
 * follows it to its end.
 */
export function useRunCleanup(run: Run, onDeleted: () => void): { items: MoreMenuItem[]; notice: ReactNode } {
  const client = useQueryClient();
  const [error, setError] = useState<string>();
  const [asking, setAsking] = useState<'unmerged' | 'delete'>();
  const [unmerged, setUnmerged] = useState('');
  const [pending, setPending] = useState<PrunePending>();

  const events = useQuery({
    queryKey: ['prune-outcome', run.id, pending?.since],
    queryFn: () => api<RunDetail>(`/api/runs/${run.id}`),
    enabled: pending !== undefined,
    select: (detail) => detail.events,
    refetchInterval: (query) =>
      prunePendingNote(pending, [run], query.state.data?.events)?.failed === false ? 5_000 : false,
  });
  const refetchEvents = events.refetch;
  useEffect(() => {
    if (pending) void refetchEvents();
  }, [run.lastEvent, pending, refetchEvents]);
  const note = prunePendingNote(pending, [run], events.data);

  const prune = async (force: boolean) => {
    setError(undefined);
    setAsking(undefined);
    try {
      const res = await api<PruneWorktreeResponse>(
        `/api/runs/${run.id}/worktree/prune`,
        'POST',
        force ? { force: true } : {},
      );
      setPending(res.pending ? { runId: run.id, since: res.since ?? null } : undefined);
      await client.invalidateQueries({ queryKey: liveKeys.runs });
    } catch (e) {
      if (e instanceof ApiRequestError && e.code === 'worktree_has_work') {
        setUnmerged(e.message);
        setAsking('unmerged');
      } else setError(errorMessage(e));
    }
  };
  const remove = async () => {
    setError(undefined);
    setAsking(undefined);
    try {
      await api(`/api/runs/${run.id}`, 'DELETE');
      await client.invalidateQueries({ queryKey: liveKeys.runs });
      onDeleted();
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const items: MoreMenuItem[] = run.endedAt
    ? [
        ...(run.worktreePath
          ? [{ id: 'prune', label: t('Remove worktree'), onSelect: () => void prune(false) }]
          : []),
        { id: 'delete', label: t('Delete run'), danger: true, onSelect: () => setAsking('delete') },
      ]
    : [];

  return {
    items,
    notice: (
      <>
        {asking && (
          <div className="banner banner-warn" role="alertdialog" aria-label={t('Confirm')}>
            <p>
              {asking === 'delete'
                ? t('Delete this run and its history? Its branch stays.')
                : t('{unmerged} Remove the worktree anyway?', { unmerged })}
            </p>
            <div className="actions">
              <button
                type="button"
                className="btn btn-sm danger"
                onClick={() => void (asking === 'delete' ? remove() : prune(true))}
              >
                {asking === 'delete' ? t('Delete run') : t('Remove worktree')}
              </button>
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setAsking(undefined)}>
                {t('Cancel')}
              </button>
            </div>
          </div>
        )}
        {note && (
          <div className={`banner ${note.failed ? 'banner-error' : 'banner-info'}`} role="status">
            {note.text}
          </div>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
      </>
    ),
  };
}
