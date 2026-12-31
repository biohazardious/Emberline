import type { AssistantMessage, DeployView } from '@emberline/protocol';
import { useState } from 'react';
import { Link } from 'wouter';
import { errorMessage } from '../../api';
import { deploymentText, placeText } from '../../deployText';
import { useApi } from '../../hooks/useApi';
import { t } from '../../i18n';
import { projectPath } from '../../projectPaths';
import { Select } from '../ui/Select';
import { DeploymentLogView } from '../deploy/DeploymentLogView';
import { deployUrl } from '../deploy/DeployTab';
import { MissingFiles } from '../deploy/MissingFiles';

export interface SeenDeploy {
  commit: string;
  serverId: string;
  folder: string;
  command: string;
}

/** What a yes would deploy, as it stands now; null while it is not known or not possible. */
export function useDeployStep(projectId: string, wanted: string | undefined) {
  const { data, error } = useApi<DeployView>(deployUrl(projectId), 60_000);
  const [picked, setPicked] = useState<string>();
  const places = data?.places ?? [];
  const byName = places.find((place) => place.name.toLowerCase() === wanted?.toLowerCase());
  // With several and none named, the person chooses.
  const target =
    places.find((place) => place.id === picked) ??
    byName ??
    (places.length === 1 && !wanted ? places[0] : undefined);
  const seen: SeenDeploy | null =
    target && data?.next
      ? {
          commit: data.next.commit,
          serverId: target.serverId,
          folder: target.folder,
          command: target.command,
        }
      : null;
  return { view: data, error, seen, place: target, pick: setPicked };
}

/** The deploy on a card that is still open. */
export function DeployStep({
  view,
  error,
  projectId,
  place: target,
  pick,
}: Pick<ReturnType<typeof useDeployStep>, 'view' | 'error' | 'place' | 'pick'> & { projectId: string }) {
  if (!view)
    return <p className="muted small">{error === undefined ? t('Loading…') : errorMessage(error)}</p>;
  const { places, servers, next, branch } = view;
  if (places.length === 0 || !next)
    return (
      <p>
        {places.length > 0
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
      {(places.length > 1 || !target) && (
        <label className="field">
          {t('Where to')}
          <Select className="input" value={target?.id ?? ''} onChange={pick}>
            {!target && <option value="">{t('Choose a place')}</option>}
            {places.map((place) => (
              <option key={place.id} value={place.id}>
                {place.name}
              </option>
            ))}
          </Select>
        </label>
      )}
      {target && <Goes target={target} servers={servers} commit={next.commit} />}
      <MissingFiles files={next.missing} before />
    </>
  );
}

function Goes({
  target,
  servers,
  commit,
}: {
  target: DeployView['places'][number];
  servers: DeployView['servers'];
  commit: string;
}) {
  return (
    <>
      <p className="muted small">
        {t('Goes to {server}, into {folder}.', {
          server: placeText(target.name, servers.find((server) => server.id === target.serverId)?.name ?? ''),
          folder: target.folder,
        })}{' '}
        {target.live?.commit === commit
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
      <MissingFiles files={deployment.missing} />
      <DeploymentLogView deployment={deployment} />
      <p>
        <Link href={`${projectPath(deployment.projectId, 'git')}#deploy`}>{t('Open the Deploy page')}</Link>
      </p>
    </>
  );
}
