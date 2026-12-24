import type { Deployment, DeploymentLog } from '@emberline/protocol';
import { useEffect, useRef } from 'react';
import { errorMessage } from '../../api';
import { isOpen } from '../../deployText';
import { useApi } from '../../hooks/useApi';
import { t } from '../../i18n';
import { Disclosure } from '../ui/Disclosure';
import './deploy.css';

function LogText({ deployment }: { deployment: Deployment }) {
  const open = isOpen(deployment);
  const { data, error, refresh } = useApi<DeploymentLog>(
    `/api/projects/${deployment.projectId}/deployments/${deployment.id}/log`,
    open ? 2_000 : false,
  );
  const ref = useRef<HTMLPreElement>(null);
  // What it printed last came after the last look.
  useEffect(() => void refresh(), [open, refresh]);
  useEffect(() => {
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [data?.text]);
  if (!data)
    return <p className="muted small">{error === undefined ? t('Loading…') : errorMessage(error)}</p>;
  return (
    <pre ref={ref} className="deploy-log" tabIndex={0} aria-label={t('What the server printed')}>
      {data.text}
    </pre>
  );
}

/** What the server printed, read only when a person opens it. */
export function DeploymentLogView({ deployment }: { deployment: Deployment }) {
  if (!deployment.hasLog) return null;
  return (
    <Disclosure label={t('What the server printed')}>
      <LogText deployment={deployment} />
    </Disclosure>
  );
}
