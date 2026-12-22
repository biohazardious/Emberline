import { formatAgentDisplayName } from '../../agentLabel';
import type { Run, RunDetail } from '@emberline/protocol';
import { KeyRound, TriangleAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'wouter';
import { api } from '../../api';
import { extractFailureDetails, failureFetchNeeded } from './runEvents';
import './run-parts.css';
import { t } from '../../i18n';

export function RunFailureBanner({ run }: { run: Run }) {
  const [detail, setDetail] = useState<RunDetail>();
  const fetchNeeded = failureFetchNeeded(run);

  useEffect(() => {
    if (!fetchNeeded) return;
    let cancelled = false;
    void api<RunDetail>(`/api/runs/${run.id}`)
      .then((res) => {
        if (!cancelled) setDetail(res);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [run.id, fetchNeeded, run.stateChangedAt]);

  if (!fetchNeeded) return null;

  const { reason, exitCode, needsAuth } = extractFailureDetails(detail?.events ?? [], run.agent);

  return (
    <div className="run-failure-banner" role="alert">
      <div className="run-failure-head">
        <strong className="run-failure-title">
          <TriangleAlert className="icon" aria-hidden />{' '}
          {exitCode !== undefined
            ? t('{agentDisplayName} run failed (exit code {exitCode})', {
                agentDisplayName: formatAgentDisplayName(run.agent),
                exitCode,
              })
            : t('{agentDisplayName} run failed', { agentDisplayName: formatAgentDisplayName(run.agent) })}
        </strong>
        {needsAuth && (
          <Link href="/settings" className="btn btn-sm run-failure-auth-link">
            <KeyRound className="icon" aria-hidden /> {t('Configure auth')}
          </Link>
        )}
      </div>
      <pre className="mono run-failure-reason">{reason}</pre>
    </div>
  );
}
