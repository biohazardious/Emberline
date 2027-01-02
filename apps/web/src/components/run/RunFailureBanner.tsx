import { formatAgentDisplayName } from '../../agentLabel';
import type { Run } from '@emberline/protocol';
import { TriangleAlert } from 'lucide-react';
import { statusDetail } from '../../runStatus';
import { Disclosure } from '../ui/Disclosure';
import { extractFailureDetails, failureFetchNeeded } from './runEvents';
import { useRunDetail } from './useRunDetail';
import './run-parts.css';
import { t } from '../../i18n';

export function RunFailureBanner({ run }: { run: Run }) {
  const fetchNeeded = failureFetchNeeded(run);
  const detail = useRunDetail(run, fetchNeeded);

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
