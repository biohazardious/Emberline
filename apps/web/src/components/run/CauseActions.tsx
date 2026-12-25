import { type Run, type RunCause } from '@emberline/protocol';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'wouter';
import { api, errorMessage } from '../../api';
import { liveKeys } from '../../hooks/liveData';
import { t } from '../../i18n';
import { HandoffMenu } from '../QuotaLanes';
import { settingsPath } from '../settings/sections';

/** Where the cause is solved; none for one that only another agent or model solves. */
function fixLink(cause: RunCause): { href: string; label: string } | null {
  switch (cause) {
    case 'sign_in':
      return { href: settingsPath('providers'), label: t('Sign in again') };
    case 'not_installed':
      return { href: settingsPath('providers'), label: t('Install the agent') };
    case 'model_server':
      return { href: settingsPath('local-models'), label: t('Check the model server') };
    default:
      return null;
  }
}

/** The ways on for a run whose agent could not work: solve it, try again, or use another agent. */
export function CauseActions({ run, cause }: { run: Run; cause: RunCause }) {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const link = fixLink(cause);

  const tryAgain = async () => {
    setBusy(true);
    setError(undefined);
    try {
      // An agent that never got to start has no session to go on with: a new run takes the task over.
      if (run.resumable || !run.endedAt) await api(`/api/runs/${run.id}/resume`, 'POST', {});
      else
        await api(`/api/runs/${run.id}/handoff`, 'POST', {
          route: { agent: run.agent, model: run.model, credential: run.credential },
        });
      await client.invalidateQueries({ queryKey: liveKeys.runs });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <p className="ask-row">
        {link && (
          <Link href={link.href} className="btn btn-sm btn-primary">
            {link.label}
          </Link>
        )}
        {cause !== 'model_gone' && (
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void tryAgain()}>
            {t('Try again')}
          </button>
        )}
      </p>
      <HandoffMenu run={run} />
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}
