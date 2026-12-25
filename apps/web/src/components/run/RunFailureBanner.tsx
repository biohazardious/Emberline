import { formatAgentDisplayName } from '../../agentLabel';
import type { Run, RunDetail } from '@emberline/protocol';
import { TriangleAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../../api';
import { statusDetail } from '../../runStatus';
import { Disclosure } from '../ui/Disclosure';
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

  const { reason, exitCode } = extractFailureDetails(detail?.events ?? [], run.agent);
  const said = statusDetail(run.status);
  const agentDisplayName = formatAgentDisplayName(run.agent);

  return (
    <div className="run-failure-banner" role="alert">
      <strong className="run-failure-title">
        <TriangleAlert className="icon" aria-hidden />{' '}
        {exitCode !== undefined && !run.status.cause
          ? t('{agentDisplayName} run failed (exit code {exitCode})', { agentDisplayName, exitCode })
          : t('{agentDisplayName} run failed', { agentDisplayName })}
      </strong>
      {run.status.cause ? (
        <>
          <p className="run-failure-said">{said}</p>
          <Disclosure label={t('What the agent reported')}>
            <pre className="mono run-failure-reason">{reason}</pre>
          </Disclosure>
        </>
      ) : (
        <pre className="mono run-failure-reason">{reason}</pre>
      )}
    </div>
  );
}
