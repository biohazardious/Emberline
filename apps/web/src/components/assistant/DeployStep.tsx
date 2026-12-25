import type { AssistantMessage, DeployView } from '@emberline/protocol';
import { Link } from 'wouter';
import { errorMessage } from '../../api';
import { deploymentText } from '../../deployText';
import { useApi } from '../../hooks/useApi';
import { t } from '../../i18n';
import { projectPath } from '../../projectPaths';
import { DeploymentLogView } from '../deploy/DeploymentLogView';
import { deployUrl } from '../deploy/DeployTab';

export interface SeenDeploy {
  commit: string;
  serverId: string;
  folder: string;
  command: string;
}

/** What a yes would deploy, as it stands now; null while it is not known or not possible. */
export function useDeployStep(projectId: string) {
  const { data, error } = useApi<DeployView>(deployUrl(projectId), 60_000);
  const target = data?.target;
  const seen: SeenDeploy | null =
    target && data.next
      ? {
          commit: data.next.commit,
          serverId: target.serverId,
          folder: target.folder,
          command: target.command,
        }
      : null;
  return { view: data, error, seen };
}

/** The deploy on a card that is still open. */
export function DeployStep({
  view,
  error,
  projectId,
}: {
  view: DeployView | undefined;
  error: unknown;
  projectId: string;
}) {
  if (!view)
    return <p className="muted small">{error === undefined ? t('Loading…') : errorMessage(error)}</p>;
  const { target, servers, next, live, branch } = view;
  if (!target || !next)
    return (
      <p>
        {target
          ? t('There is no commit on {branch} yet.', { branch })
          : t('This project has no server to deploy to yet.')}{' '}
        <Link href={`${projectPath(projectId, 'git')}#deploy`}>{t('Open the Deploy page')}</Link>
      </p>
    );
  return (
    <>
      <p>
        <code>{next.commit.slice(0, 8)}</code> {next.subject}
      </p>
      <p className="muted small">
        {t('Goes to {server}, into {folder}.', {
          server: servers.find((server) => server.id === target.serverId)?.name ?? '',
          folder: target.folder,
        })}{' '}
        {live?.commit === next.commit
          ? t('This version runs there already.')
          : t('If it fails, the version from before comes back.')}
      </p>
      {target.command ? (
        <div className="assistant-deploy-command">
          <p className="muted small">{t('Then this runs in that folder:')}</p>
          <pre tabIndex={0}>{target.command}</pre>
        </div>
      ) : (
        <p className="muted small">{t('No command runs there afterwards.')}</p>
      )}
    </>
  );
}

/** How the deploy goes that the person said yes to. */
export function DeployProgress({ deployment }: { deployment: AssistantMessage['deployment'] }) {
  if (!deployment) return <p className="muted">{t('This deploy is not known any more.')}</p>;
  return (
    <>
      <p>
        <code>{deployment.commit.slice(0, 8)}</code> {deployment.subject}
      </p>
      <p className={deployment.state === 'failed' ? 'form-error' : 'muted small'} role="status">
        {deploymentText(deployment)}
      </p>
      <DeploymentLogView deployment={deployment} />
      <p>
        <Link href={`${projectPath(deployment.projectId, 'git')}#deploy`}>{t('Open the Deploy page')}</Link>
      </p>
    </>
  );
}
