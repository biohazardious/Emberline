import type { Run, Ticket } from '@emberline/protocol';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { api, errorMessage } from '../../api';
import { liveKeys, useProjectTicket } from '../../hooks/liveData';
import { blockingMessage, leftFilesText, unmergeableText } from '../../reviewComments';
import { type MergeConsent, type MergeOutcome, mergeRun } from '../../runMerge';
import { toastInfo } from '../../toast';
import { HoldRecovery, SyncResolutionBanner } from '../HoldRecovery';
import { t } from '../../i18n';

export interface RunMerge {
  busy: boolean;
  merge: (consent?: MergeConsent) => Promise<void>;
  /** Closes the run, and its task, without merging. */
  discard: () => Promise<void>;
  notice: ReactNode;
}

/** Merging a run's work and closing its task, or closing it without; `notice` says what stood in the way. */
export function useRunMerge(
  run: Run,
  /** Puts a prepared message for the agent where the person can send it. */
  onAnswer: (text: string) => void,
): RunMerge {
  const client = useQueryClient();
  const ticket = useProjectTicket(run);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  // It belongs to the state it was asked in: once the agent goes on, the answer is old.
  const [refused, setRefused] = useState<{ outcome: MergeOutcome; at: string; consent: MergeConsent }>();
  const outcome = refused?.at === run.stateChangedAt ? refused.outcome : undefined;
  const name = ticket?.key ?? t('this run');

  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(undefined);
    setRefused(undefined);
    try {
      await fn();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
      void client.invalidateQueries({ queryKey: liveKeys.runs });
      void client.invalidateQueries({ queryKey: ['run-recovery', run.id] });
      void client.invalidateQueries({ queryKey: ['diff-summary', run.id] });
    }
  };
  const closeTask = async () => {
    if (run.ticketId) await api<Ticket>(`/api/tickets/${run.ticketId}`, 'PATCH', { status: 'done' });
  };

  const merge = (consent: MergeConsent = {}) =>
    act(async () => {
      const result = await mergeRun(run, consent);
      if (result.kind === 'error') throw new Error(result.text);
      if (result.kind !== 'merged') return setRefused({ outcome: result, at: run.stateChangedAt, consent });
      if (ticket?.status !== 'done') await closeTask();
      toastInfo(result.toast);
    });
  const discard = () =>
    act(async () => {
      if (run.ticketId) await closeTask();
      else await api(`/api/runs/${run.id}/dismiss`, 'POST', {});
    });

  return {
    busy,
    merge,
    discard,
    notice: (
      <>
        {outcome?.kind === 'resolving' && (
          <SyncResolutionBanner notice={outcome} onDismiss={() => setRefused(undefined)} />
        )}
        {outcome?.kind === 'manual_conflict' && (
          <HoldRecovery
            run={run}
            conflictFallback={{ conflicts: outcome.conflicts, ticketKey: ticket?.key }}
            onAnswer={onAnswer}
            onDiscard={discard}
            onMerge={() => merge()}
          />
        )}
        {outcome?.kind === 'left_files' && (
          <div className="banner banner-warn" role="alert">
            <p>{leftFilesText(outcome.files, name)}</p>
            <div className="actions">
              <button
                type="button"
                className="btn btn-sm"
                disabled={busy}
                onClick={() => void merge({ ...refused?.consent, acceptFiles: true })}
              >
                {t('Merge these too')}
              </button>
              <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void discard()}>
                {t('Close without merging')}
              </button>
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setRefused(undefined)}>
                {t('Cancel')}
              </button>
            </div>
          </div>
        )}
        {(outcome?.kind === 'blocked' || outcome?.kind === 'unmergeable') && (
          <div className="banner banner-warn" role="alert">
            <p>
              {outcome.kind === 'blocked'
                ? t('{blockingMessage} on {name}. Nothing was merged.', {
                    blockingMessage: blockingMessage(outcome.count),
                    name,
                  })
                : unmergeableText(outcome.why, name)}
            </p>
            <div className="actions">
              <button
                type="button"
                className="btn btn-sm"
                disabled={busy}
                onClick={() =>
                  void (outcome.kind === 'blocked' ? merge({ ...refused?.consent, force: true }) : discard())
                }
              >
                {outcome.kind === 'blocked' ? t('Merge anyway') : t('Close without merging')}
              </button>
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setRefused(undefined)}>
                {t('Cancel')}
              </button>
            </div>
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
