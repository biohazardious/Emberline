import type { ProjectGroup, RecoverySuggestion, Run, RunRecovery } from '@emberline/protocol';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'wouter';
import { api, errorMessage } from '../api';
import { copyText } from '../clipboard';
import {
  buildManualConflictRecovery,
  type ConflictHoldFallback,
  discardConfirm,
  initialAnswerText,
  recoverErrorText,
  recoveryApplies,
  waitSuggestionHref,
} from '../holdRecovery';
import { groupOf } from '../hooks/useProjectGroups';
import { runPath } from '../projectPaths';
import { asSentence } from '../sentence';
import type { SyncResolvingNotice } from '../syncResolution';
import { Disclosure } from './ui/Disclosure';
import './run/run-parts.css';
import { t, tServer } from '../i18n';

interface Props {
  run: Run;
  /** Puts a prepared message for the agent in the box where the person can change and send it. */
  onAnswer: (text: string) => void;
  /** Closes the task without merging. */
  onDiscard: () => Promise<void> | void;
  onMerge: () => Promise<void> | void;
  /** Lets a run that only planned do the work. */
  onStartWork?: () => Promise<void> | void;
  /** Conflicts of a merge a person asked for, on a run that is not held. */
  conflictFallback?: ConflictHoldFallback | null;
}

/** Info banner shown when a person's accept/merge escalates to the agent or a resolver run. */
export function SyncResolutionBanner({
  notice,
  onDismiss,
}: {
  notice: Pick<SyncResolvingNotice, 'text' | 'href' | 'linkLabel'>;
  onDismiss?: () => void;
}) {
  return (
    <div className="banner banner-info sync-resolution-banner" role="status">
      <span>{notice.text}</span>
      <Link href={notice.href} className="btn btn-sm">
        {notice.linkLabel}
      </Link>
      {onDismiss && (
        <button type="button" className="btn btn-sm btn-ghost" onClick={onDismiss}>
          {t('Dismiss')}
        </button>
      )}
    </div>
  );
}

/** The held run's recovery (`GET /api/runs/:id/recovery`), shared by the hold block and the answer box. */
export function useRunRecovery(run: Run) {
  return useQuery({
    queryKey: ['run-recovery', run.id],
    queryFn: () => api<RunRecovery | null>(`/api/runs/${run.id}/recovery`),
    enabled: recoveryApplies(run),
  });
}

/** Why a finished run is held and the ways out of it (`GET /api/runs/:id/recovery`). Key it by run id. */
export function HoldRecovery({ conflictFallback, ...props }: Props) {
  const { run } = props;
  const query = useRunRecovery(run);
  const rec =
    (recoveryApplies(run) ? query.data : null) ??
    (conflictFallback && conflictFallback.conflicts.length > 0
      ? buildManualConflictRecovery(run, conflictFallback)
      : null);
  return rec && <HoldRecoveryBlock {...props} rec={rec} />;
}

function HoldRecoveryBlock({
  run,
  rec,
  onAnswer,
  onDiscard,
  onMerge,
  onStartWork,
}: Omit<Props, 'conflictFallback'> & { rec: RunRecovery }) {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [confirming, setConfirming] = useState(false);
  const [copied, setCopied] = useState<string>();

  const cachedRuns = client.getQueryData<Run[]>(['runs']);
  const resolverRunId = run.handedOffTo ?? cachedRuns?.find((r) => r.predecessorRunId === run.id)?.id ?? null;

  const group = groupOf(client.getQueryData<ProjectGroup[]>(['api', '/api/project-groups']), run.projectId);
  const groupHref = group ? `/groups/${group.id}` : '/projects';

  const canDeliver = rec.delivery !== 'none';

  const guarded = async (action: () => Promise<void> | void) => {
    setBusy(true);
    setError(undefined);
    try {
      await action();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  };

  /** The run says "Running checks" until they are done; it is held anew when they fail. */
  const runChecks = async () => {
    await api<Run>(`/api/runs/${run.id}/run-checks`, 'POST');
    await Promise.all([
      client.invalidateQueries({ queryKey: ['run-recovery', run.id] }),
      client.invalidateQueries({ queryKey: ['runs'] }),
      client.invalidateQueries({ queryKey: ['run', run.id] }),
    ]);
  };

  const copy = async (key: string, value: string) => {
    if (await copyText(value)) {
      setCopied(key);
    } else {
      setError(t('Could not copy to the clipboard.'));
    }
  };

  const promptButton = (s: RecoverySuggestion) => {
    const prompt = s.prompt ?? '';
    if (!canDeliver) {
      return (
        <button type="button" className="btn btn-sm" onClick={() => void copy(s.id, prompt)}>
          {copied === s.id ? t('Copied') : t('Copy')}: {tServer(s.label)}
        </button>
      );
    }
    return (
      <button
        type="button"
        className="btn btn-sm"
        disabled={busy}
        onClick={() => onAnswer(initialAnswerText(s))}
      >
        {tServer(s.label)}
      </button>
    );
  };

  return (
    <section className="hold-recovery" aria-label={t('Held run')}>
      <div className="hold-recovery-head">
        <strong>{tServer(rec.label)}</strong>
        <span className="muted small">{asSentence(tServer(rec.why), rec.mainBranch)}</span>
      </div>
      {rec.output && (
        <Disclosure label={t('What the checks printed')}>
          <pre className="hold-recovery-output" tabIndex={0}>
            {rec.output}
          </pre>
        </Disclosure>
      )}
      {!canDeliver && <p className="muted small hold-recovery-none">{recoverErrorText('no_session', '')}</p>}
      <ul className="hold-recovery-list">
        {rec.suggestions.map((s) => {
          const waitHref =
            s.id === 'open_group_plan'
              ? groupHref
              : s.kind === 'manual'
                ? waitSuggestionHref(s, run, resolverRunId)
                : null;
          const isManualSteps = s.kind === 'manual' && !waitHref;

          if (isManualSteps) {
            return (
              <li key={s.id} className="hold-recovery-item">
                {s.detail && <span className="muted small hold-recovery-detail">{tServer(s.detail)}</span>}
                <Disclosure label={tServer(s.label)}>
                  <div className="hold-recovery-manual">
                    {s.files.length > 0 && (
                      <ul className="hold-recovery-files mono small">
                        {s.files.map((f) => (
                          <li key={f}>{f}</li>
                        ))}
                      </ul>
                    )}
                    {s.commands.map((c) => (
                      <div key={c} className="hold-recovery-command">
                        <code className="mono small">{c}</code>
                        <button
                          type="button"
                          className="btn btn-xs btn-ghost"
                          onClick={() => void copy(c, c)}
                        >
                          {copied === c ? t('Copied') : t('Copy')}
                        </button>
                      </div>
                    ))}
                  </div>
                </Disclosure>
              </li>
            );
          }

          return (
            <li key={s.id} className="hold-recovery-item">
              {s.detail && <span className="muted small hold-recovery-detail">{tServer(s.detail)}</span>}
              {s.kind === 'prompt' && promptButton(s)}
              {s.kind === 'discard' &&
                (confirming ? (
                  <span className="hold-recovery-confirm">
                    <span className="small">{discardConfirm(s).question}</span>
                    <button
                      type="button"
                      className="btn btn-sm danger"
                      disabled={busy}
                      onClick={() => void guarded(onDiscard)}
                    >
                      {discardConfirm(s).confirm}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      onClick={() => setConfirming(false)}
                    >
                      {t('Cancel')}
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={busy}
                    onClick={() => setConfirming(true)}
                  >
                    {tServer(s.label)}
                  </button>
                ))}
              {s.kind === 'run_checks' && (
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busy}
                  onClick={() => void guarded(runChecks)}
                >
                  {tServer(s.label)}
                </button>
              )}
              {s.kind === 'start_work' && onStartWork && canDeliver && (
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  disabled={busy}
                  onClick={() => void guarded(onStartWork)}
                >
                  {tServer(s.label)}
                </button>
              )}
              {s.kind === 'merge' && (
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busy}
                  onClick={() => void guarded(onMerge)}
                >
                  {tServer(s.label)}
                </button>
              )}
              {s.kind === 'open_review' && (
                <Link href={runPath(run.id, 'changes')} className="btn btn-sm">
                  {tServer(s.label)}
                </Link>
              )}
              {waitHref && (
                <Link href={waitHref} className="btn btn-sm">
                  {tServer(s.label)}
                </Link>
              )}
            </li>
          );
        })}
      </ul>
      {error && (
        <div className="banner banner-error" role="alert">
          {error}
        </div>
      )}
    </section>
  );
}
