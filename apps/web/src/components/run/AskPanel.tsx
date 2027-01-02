import type { Run } from '@emberline/protocol';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Link } from 'wouter';
import { answerOffered } from '../../answer';
import { api, errorMessage } from '../../api';
import { recoveryApplies } from '../../holdRecovery';
import { liveKeys } from '../../hooks/liveData';
import { runPath } from '../../projectPaths';
import { statusDetail } from '../../runStatus';
import { HoldRecovery, useRunRecovery } from '../HoldRecovery';
import { AnswerBox } from './AnswerBox';
import { CauseActions } from './CauseActions';
import { RemindLater } from './RemindLater';
import { RunFailureBanner } from './RunFailureBanner';
import { useRunMerge } from './useRunMerge';
import './ask.css';
import { t } from '../../i18n';

/** What a run needs and the ways to give it: an answer, a way out of a hold, or a new try. */
export function AskPanel({
  run,
  onRunPage = false,
}: {
  run: Run;
  /** The run is open already. */ onRunPage?: boolean;
}) {
  const client = useQueryClient();
  /** What is under way: the path of its request. */
  const [doing, setDoing] = useState<string | null>(null);
  const busy = doing !== null;
  const [error, setError] = useState<string>();
  const [prepared, setPrepared] = useState<{ text: string }>();
  const held = recoveryApplies(run);
  const recovery = useRunRecovery(run);
  const merge = useRunMerge(run, (text) => setPrepared({ text }));
  const answerable = answerOffered(run, recovery.data);
  const startWork = useRef<(() => Promise<void>) | null>(null);
  const { cause } = run.status;

  if (answerable || held) {
    return (
      <>
        {held && (
          <HoldRecovery
            key={run.id}
            run={run}
            onAnswer={(text) => setPrepared({ text })}
            onDiscard={merge.discard}
            onMerge={() => merge.merge()}
            onStartWork={() => startWork.current?.()}
          />
        )}
        {merge.notice}
        {cause && (
          <div className="ask">
            <p className="ask-text">{statusDetail(run.status)}</p>
            <CauseActions run={run} cause={cause} />
          </div>
        )}
        {/* An agent that cannot work reads no answer. */}
        {answerable && !cause && (
          <AnswerBox
            run={run}
            hasOwnText={held}
            prepared={prepared}
            planShown={onRunPage}
            startWork={startWork}
          />
        )}
        <RemindLater run={run} />
      </>
    );
  }

  const act = async (path: string) => {
    setDoing(path);
    setError(undefined);
    try {
      await api(`/api/runs/${run.id}/${path}`, 'POST', {});
      await client.invalidateQueries({ queryKey: liveKeys.runs });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setDoing(null);
    }
  };

  const failed = run.status.reason === 'failed';
  const paused = run.attention?.reason === 'token_limit';
  const detail = statusDetail(run.status);
  return (
    <div className="ask">
      {failed && onRunPage ? <RunFailureBanner run={run} /> : detail && <p className="ask-text">{detail}</p>}
      {failed && cause && <CauseActions run={run} cause={cause} />}
      <p className="ask-row">
        {paused && (
          <>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={busy}
              onClick={() => void act('resume')}
            >
              {doing === 'resume' ? t('Starting…') : t('Go on')}
            </button>
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void act('stop')}>
              {doing === 'stop' ? t('Stopping…') : t('Stop run')}
            </button>
          </>
        )}
        {run.resumable && !cause && (
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void act('resume')}>
            {doing === 'resume' ? t('Starting…') : t('Try again')}
          </button>
        )}
        {!failed && run.terminalId && (
          <Link href={runPath(run.id, 'terminal')} className="btn btn-sm">
            {t('Open terminal')}
          </Link>
        )}
        {!onRunPage && (
          <Link href={runPath(run.id)} className="btn btn-sm">
            {failed ? t('See what went wrong') : t('Open run')}
          </Link>
        )}
        {failed && (
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            disabled={busy}
            onClick={() => void act('dismiss')}
          >
            {t('Dismiss')}
          </button>
        )}
      </p>
      {!failed && <RemindLater run={run} />}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
