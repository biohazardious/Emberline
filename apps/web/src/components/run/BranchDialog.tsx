import { BRANCH_PROMPT_MAX, type Run, type RunTimeline, type TimelineTurn } from '@emberline/protocol';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useLocation } from 'wouter';
import { formatAgentDisplayName } from '../../agentLabel';
import { api, errorMessage } from '../../api';
import { formatTokensCompact } from '../quota/QuotaUsageDetails';
import { liveKeys } from '../../hooks/liveData';
import { t } from '../../i18n';
import { runPath } from '../../projectPaths';
import { Modal } from '../ui/Modal';

/** Another try from one of the agent's answers: the person says what to do instead. */
export function BranchDialog({
  run,
  turn,
  kind,
  onClose,
}: {
  run: Run;
  turn: TimelineTurn;
  kind: RunTimeline['branch'];
  onClose: () => void;
}) {
  const client = useQueryClient();
  const [, navigate] = useLocation();
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const start = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const made = await api<Run>(`/api/runs/${run.id}/branch`, 'POST', {
        point: turn.point,
        prompt: prompt.trim(),
      });
      await client.invalidateQueries({ queryKey: liveKeys.runs });
      onClose();
      navigate(runPath(made.id));
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };

  return (
    <Modal id="branch" title={t('Branch from here')} onClose={onClose}>
      <form
        className="branch-form"
        onSubmit={(e) => {
          e.preventDefault();
          void start();
        }}
      >
        <p>
          {t(
            'A copy of the agent goes on from this point, with the files as they were then. You compare both and keep one.',
          )}
        </p>
        <label className="modal-field">
          {t('What should it do instead?')}
          <textarea
            className="input"
            rows={4}
            maxLength={BRANCH_PROMPT_MAX}
            value={prompt}
            autoFocus
            onChange={(e) => setPrompt(e.target.value)}
          />
        </label>
        {kind === 'summary' ? (
          <p className="muted small">
            {t(
              "{agent} can't go back to an earlier point. It gets the files and a summary of the conversation.",
              { agent: formatAgentDisplayName(run.agent) },
            )}
          </p>
        ) : (
          turn.contextTokens !== null && (
            <p className="muted small">
              {t('It reads the conversation up to here again: about {n} tokens.', {
                n: formatTokensCompact(turn.contextTokens),
              })}
            </p>
          )
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="modal-actions">
          <button type="submit" className="btn btn-primary" disabled={busy || !prompt.trim()}>
            {busy ? t('Starting…') : t('Start branch')}
          </button>
        </div>
      </form>
    </Modal>
  );
}
