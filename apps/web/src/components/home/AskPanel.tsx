import type { Run } from '@emberline/protocol';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'wouter';
import { answerOffered, canSend, refreshAfterAnswer } from '../../answerDialog';
import { api, errorMessage } from '../../api';
import { liveKeys } from '../../hooks/liveData';
import { recoveryApplies } from '../../holdRecovery';
import { statusDetail } from '../../runStatus';
import { HoldRecovery, useRunRecovery } from '../HoldRecovery';
import { useAnswerDialog } from '../useAnswerDialog';

/** The question with its options and a box for another answer, answered without leaving Home. */
function InlineAnswer({
  run,
  onMore,
  hasOwnText,
}: {
  run: Run;
  /** Opens the dialog, which also takes files and can suggest an answer. */
  onMore: () => void;
  /** The recovery block above already says what the agent needs. */
  hasOwnText: boolean;
}) {
  const client = useQueryClient();
  const state = useAnswerDialog({
    run,
    onClose: () => undefined,
    onSent: () => refreshAfterAnswer(client, run.id),
  });
  const { question } = state;
  const permission = (question?.kind ?? run.status.reason) === 'permission';
  const text = question?.text || statusDetail(run.status) || 'The agent did not say what it needs.';

  return (
    <div className="ask">
      {!hasOwnText && <p className="ask-text">{text}</p>}
      {permission ? (
        <p className="ask-row">
          {run.terminalId ? (
            <Link href={`/terminals/${run.terminalId}`} className="btn btn-sm">
              Answer in the terminal
            </Link>
          ) : (
            <span className="muted">This prompt is answered in the agent&apos;s terminal.</span>
          )}
        </p>
      ) : (
        <>
          {question && question.options.length > 0 && (
            <div className="ask-row" role="group" aria-label="Options the agent offered">
              {question.options.map((option, i) => (
                <button
                  key={`${i}-${option.label}`}
                  type="button"
                  className="btn btn-sm ask-option"
                  disabled={state.busy}
                  onClick={() => state.onQuickOption(i)}
                >
                  {option.label}
                  {option.detail && <span className="muted">{option.detail}</span>}
                </button>
              ))}
            </div>
          )}
          <form
            className="ask-form"
            onSubmit={(e) => {
              e.preventDefault();
              state.onSend();
            }}
          >
            <textarea
              ref={state.textRef}
              className="input"
              rows={1}
              maxLength={20_000}
              aria-label="Your answer"
              placeholder={question?.options.length ? 'Write another answer' : 'Write your answer'}
              value={state.text}
              onChange={(e) => state.onText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  state.onSend();
                }
              }}
            />
            <button
              type="submit"
              className="btn btn-sm btn-primary"
              disabled={!canSend(state.text, state.files, state.busy)}
            >
              {state.busy ? 'Sending…' : 'Send'}
            </button>
            <button type="button" className="btn btn-sm btn-ghost" onClick={onMore}>
              Attach files
            </button>
          </form>
        </>
      )}
      {state.error && (
        <p className="form-error" role="alert">
          {state.error}
        </p>
      )}
    </div>
  );
}

/** What a run needs and the ways to give it: an answer, a way out of a hold, or a new try. */
export function AskPanel({
  run,
  onOpen,
  onAnswer,
}: {
  run: Run;
  onOpen: () => void;
  /** Opens the Answer dialog with this start text. */
  onAnswer: (text: string) => void;
}) {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const held = recoveryApplies(run);
  const recovery = useRunRecovery(run);

  if (answerOffered(run, recovery.data) || held) {
    return (
      <>
        {held && <HoldRecovery key={run.id} run={run} onAnswer={onAnswer} />}
        {answerOffered(run, recovery.data) && (
          <InlineAnswer run={run} hasOwnText={held} onMore={() => onAnswer('')} />
        )}
      </>
    );
  }

  const act = async (path: string) => {
    setBusy(true);
    setError(undefined);
    try {
      await api(`/api/runs/${run.id}/${path}`, 'POST', {});
      await client.invalidateQueries({ queryKey: liveKeys.runs });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const failed = run.status.reason === 'failed';
  const detail = statusDetail(run.status);
  return (
    <div className="ask">
      {detail && <p className="ask-text">{detail}</p>}
      <p className="ask-row">
        {run.resumable && (
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void act('resume')}>
            Try again
          </button>
        )}
        {!failed && run.terminalId && (
          <Link href={`/terminals/${run.terminalId}`} className="btn btn-sm">
            Open terminal
          </Link>
        )}
        <button type="button" className="btn btn-sm" onClick={onOpen}>
          {failed ? 'See what went wrong' : 'Open run'}
        </button>
        {failed && (
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            disabled={busy}
            onClick={() => void act('dismiss')}
          >
            Dismiss
          </button>
        )}
      </p>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
