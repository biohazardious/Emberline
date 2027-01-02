import type { Deployment, DeployPlace, DeployView, SetDeployPlaceBody } from '@emberline/protocol';
import { type FormEvent, type ReactNode, useRef, useState } from 'react';
import { Link } from 'wouter';
import { api, errorMessage } from '../../api';
import { deploymentText, isOpen, placeText } from '../../deployText';
import { useApi } from '../../hooks/useApi';
import { dateLocale, t } from '../../i18n';
import { SectionState } from '../SectionState';
import { settingsPath } from '../settings/sections';
import { Modal } from '../ui/Modal';
import { Select } from '../ui/Select';
import { DeploymentLogView } from './DeploymentLogView';
import { DeployChangeList } from './DeployChangeList';
import { MissingFiles } from './MissingFiles';
import '../../git-page.css';
import './deploy.css';

const when = (iso: string) =>
  new Date(iso).toLocaleString(dateLocale, { dateStyle: 'medium', timeStyle: 'short' });

export const deployUrl = (projectId: string): string => `/api/projects/${projectId}/deploy`;

const Commit = ({ commit, subject }: { commit: string; subject: string }) => (
  <span className="deploy-commit">
    <code>{commit.slice(0, 8)}</code> {subject}
  </span>
);

type Place = DeployView['places'][number];
type Version = NonNullable<DeployView['next']>;

function PlaceForm({
  view,
  place: before,
  projectId,
  onSaved,
  onCancel,
}: {
  view: DeployView;
  /** The one to change; none for a new one. */
  place?: DeployPlace;
  projectId: string;
  onSaved: (view: DeployView) => void;
  onCancel?: () => void;
}) {
  const { servers, places, suggestedCommand } = view;
  const [name, setName] = useState(before?.name ?? (places.length === 0 ? t('Live') : ''));
  const [serverId, setServerId] = useState(before?.serverId ?? servers[0]!.id);
  const [folder, setFolder] = useState(before?.folder ?? '');
  const [command, setCommand] = useState(before?.command ?? suggestedCommand);
  const [checkUrl, setCheckUrl] = useState(before?.checkUrl ?? '');
  const [auto, setAuto] = useState(before?.auto ?? false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const save = async (place: SetDeployPlaceBody['place']) => {
    setBusy(true);
    setError(undefined);
    try {
      onSaved(await api<DeployView>(deployUrl(projectId), 'PUT', { id: before?.id ?? null, place }));
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void save({ name, serverId, folder, command, checkUrl: checkUrl.trim() || null, auto });
  };
  return (
    <form className="form deploy-form" onSubmit={submit}>
      <label className="field">
        {t('Name of the place')}
        <input
          type="text"
          className="input"
          required
          autoComplete="off"
          maxLength={80}
          placeholder={t('Test')}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <span className="muted small">{t('Such as Test or Live. A project can have several places.')}</span>
      </label>
      <label className="field">
        {t('Server')}
        <Select className="input" value={serverId} onChange={setServerId}>
          {servers.map((server) => (
            <option key={server.id} value={server.id}>
              {server.name}
            </option>
          ))}
        </Select>
      </label>
      <label className="field">
        {t('Folder on the server')}
        <input
          type="text"
          className="input"
          required
          autoCapitalize="none"
          autoComplete="off"
          spellCheck={false}
          maxLength={500}
          placeholder="/srv/shop"
          value={folder}
          onChange={(e) => setFolder(e.target.value)}
        />
        <span className="muted small">
          {t(
            'The committed files go there. Files of the server itself, such as .env or data, stay as they are.',
          )}
        </span>
      </label>
      <label className="field">
        {t('Command after that')}
        <textarea
          className="input deploy-command"
          rows={2}
          autoCapitalize="none"
          spellCheck={false}
          maxLength={2_000}
          placeholder="docker compose up -d --build"
          value={command}
          onChange={(e) => setCommand(e.target.value)}
        />
        <span className="muted small">
          {t('It runs in the folder. When it fails, the version from before comes back.')}
        </span>
      </label>
      <label className="field">
        {t('Address that must answer (optional)')}
        <input
          type="text"
          inputMode="url"
          className="input"
          autoCapitalize="none"
          autoComplete="off"
          spellCheck={false}
          maxLength={500}
          placeholder="http://localhost:3000"
          value={checkUrl}
          onChange={(e) => setCheckUrl(e.target.value)}
        />
        <span className="muted small">
          {t('The server asks it for up to a minute. Without an answer, the version from before comes back.')}
        </span>
      </label>
      <label className="review-checkbox-label">
        <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} />
        <span>
          {t('Deploy here by itself after each merge')}
          <span className="muted small deploy-hint">
            {t(
              'Only once the project’s build and tests pass, and place by place. When a deploy fails, it waits for you.',
            )}
          </span>
        </span>
      </label>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="form-actions">
        <button type="submit" className="btn btn-sm btn-primary" disabled={busy}>
          {t('Save')}
        </button>
        {onCancel && (
          <button type="button" className="btn btn-sm btn-ghost" onClick={onCancel}>
            {t('Cancel')}
          </button>
        )}
        {before && (
          <button
            type="button"
            className="btn btn-sm btn-ghost danger"
            disabled={busy}
            onClick={() => {
              if (window.confirm(t('Forget this place? What runs on the server goes on.'))) void save(null);
            }}
          >
            {t('Remove this place')}
          </button>
        )}
      </div>
    </form>
  );
}

/** Asks before the server changes, naming exactly what goes where. */
function DeployDialog({
  projectId,
  place,
  serverName,
  version,
  back,
  onClose,
}: {
  projectId: string;
  place: Place;
  serverName: string;
  version: Version;
  back: boolean;
  onClose: (started: boolean) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const { serverId, folder, command } = place;
  const deploy = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await api<Deployment>(`/api/projects/${projectId}/deployments`, 'POST', {
        commit: version.commit,
        serverId,
        folder,
        command,
      });
      onClose(true);
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };
  return (
    <Modal
      id="deploy"
      title={
        back
          ? t('Go back to this version on {server}?', { server: placeText(place.name, serverName) })
          : t('Deploy to {server}?', { server: placeText(place.name, serverName) })
      }
      onClose={() => onClose(false)}
    >
      <p>
        <Commit {...version} />
      </p>
      {place.live ? (
        place.live.commit !== version.commit && (
          <DeployChangeList projectId={projectId} from={place.live.commit} to={version.commit} />
        )
      ) : (
        <p className="muted small">{t('Nothing was deployed there yet.')}</p>
      )}
      <p className="muted small">
        {t('Into {folder}.', { folder })} {command ? t('Then this runs:') : t('No command runs after that.')}
      </p>
      {command && <pre className="deploy-log">{command}</pre>}
      <MissingFiles files={version.missing} before />
      {back && (
        <p className="banner banner-warn">
          {t('This changes the files and restarts the app. A database stays as it is now.')}
        </p>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="modal-actions">
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void deploy()}>
          {busy ? t('Starting…') : back ? t('Go back') : t('Deploy')}
        </button>
        <button type="button" className="btn btn-ghost" autoFocus onClick={() => onClose(false)}>
          {t('Cancel')}
        </button>
      </div>
    </Modal>
  );
}

interface Asked {
  place: Place;
  version: Version;
  back: boolean;
}

/** How a place that takes the newest version by itself stands. */
function autoText(waits: Place['waits']): string {
  if (waits === null) return t('Gets the newest version by itself after each merge.');
  return {
    checks_failed: t('The newest version is not there: its build or tests did not pass.'),
    unchecked: t('The newest version goes there after the next merge, once its build and tests pass.'),
    failed: t('It deploys by itself again once a deploy you start goes well.'),
    missing: t('The newest version is not there: Git holds only a reference to some of its files.'),
  }[waits];
}

/** One place: what runs there, what can go there, and what went there before. */
function PlaceSection({
  view,
  place,
  serverName,
  onAsk,
  onEdit,
}: {
  view: DeployView;
  place: Place;
  serverName: string;
  onAsk: (asked: Asked) => void;
  onEdit: () => void;
}) {
  const { next, places } = view;
  const { live, deployments, name } = place;
  const open = places.some((x) => x.deployments.some(isOpen));
  const goingHere = deployments.some(isOpen);
  const same = next !== null && live?.commit === next.commit;
  // What was tried at another place, where that is not the newest version anyway.
  const tried = places.filter(
    (other) =>
      other.id !== place.id &&
      other.live &&
      other.live.commit !== live?.commit &&
      other.live.commit !== next?.commit,
  );
  const earlier = new Set<string>();
  return (
    <section className="git-release" aria-label={name}>
      <div>
        <h3>{name}</h3>
        <p className="muted small">
          {name === serverName ? '' : `${serverName}, `}
          <span className="mono">{place.folder}</span>
        </p>
        {place.auto && (
          <p className={place.waits ? 'deploy-waits small' : 'muted small'}>{autoText(place.waits)}</p>
        )}
      </div>
      <div>
        <h4>{t('Runs now')}</h4>
        <p>
          {live ? (
            <>
              <Commit {...live} /> <span className="muted small">{when(live.finishedAt!)}</span>
            </>
          ) : (
            <span className="muted">{t('Nothing was deployed there yet.')}</span>
          )}
        </p>
      </div>
      <div className="git-release-actions">
        <button
          type="button"
          className="btn btn-primary"
          disabled={!next || open}
          onClick={() => onAsk({ place, version: next!, back: false })}
        >
          {goingHere ? t('Deploying…') : same ? t('Deploy again') : t('Deploy the newest version')}
        </button>
        {tried.map((other) => (
          <button
            key={other.id}
            type="button"
            className="btn"
            disabled={open}
            onClick={() => onAsk({ place, version: other.live!, back: false })}
          >
            {t('Deploy the version from {place}', { place: other.name })}
          </button>
        ))}
        <button type="button" className="btn btn-ghost" disabled={open} onClick={onEdit}>
          {t('Change')}
        </button>
      </div>
      {deployments.length > 0 && (
        <div>
          <h4>{t('Deploys')}</h4>
          <ul className="deploy-list">
            {deployments.map((deployment) => {
              const { state, commit } = deployment;
              // Each version once, and not the one that runs.
              const back = state === 'live' && commit !== live?.commit && !earlier.has(commit);
              if (back) earlier.add(commit);
              return (
                <DeployRow key={deployment.id} deployment={deployment}>
                  {back && (
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      disabled={open}
                      onClick={() => onAsk({ place, version: deployment, back: true })}
                    >
                      {t('Go back to it')}
                    </button>
                  )}
                </DeployRow>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}

const stateText = (deployment: Deployment) =>
  deployment.state === 'live'
    ? t('Deployed to {server}.', { server: deployment.serverName })
    : deploymentText(deployment);

/** Says how the deploys of this visit go on and end: the rows change too much for a screen reader. */
function DeployNews({ places }: { places: readonly Place[] }) {
  const followed = useRef(new Set<number>());
  const all = places.flatMap((place) => place.deployments);
  for (const deployment of all) if (isOpen(deployment)) followed.current.add(deployment.id);
  const news = all.filter((deployment) => followed.current.has(deployment.id));
  return (
    <p className="sr-only" role="status">
      {(news.find(isOpen) ?? news[0]) && stateText((news.find(isOpen) ?? news[0])!)}
    </p>
  );
}

function DeployRow({ deployment, children }: { deployment: Deployment; children?: ReactNode }) {
  return (
    <li className="deploy-row">
      <div className="deploy-row-head">
        <Commit {...deployment} />
        <span className="muted small">{when(deployment.createdAt)}</span>
        {children}
      </div>
      <p className={deployment.state === 'failed' ? 'form-error' : 'muted small'}>{stateText(deployment)}</p>
      <MissingFiles files={deployment.missing} />
      <DeploymentLogView deployment={deployment} />
    </li>
  );
}

/** Git, Deploy: the places the project runs at, the newest version, and those from before. */
export function DeployTab({ projectId }: { projectId: string }) {
  const { data, error, loading, refresh, setData } = useApi<DeployView>(deployUrl(projectId), (view) =>
    view?.places.some((place) => place.deployments.some(isOpen)) ? 5_000 : 60_000,
  );
  /** The id of the place that is changed, or `new`. */
  const [editing, setEditing] = useState<string>();
  const [asking, setAsking] = useState<Asked>();
  if (!data)
    return (
      <SectionState
        loading={loading}
        error={error}
        onRetry={() => void refresh()}
        loadingText={t('Loading…')}
        errorPrefix={t('Could not load the deploys')}
      />
    );
  const { servers, places, next, elsewhere, branch } = data;
  if (servers.length === 0)
    return (
      <section className="git-release">
        <p>
          {t('Emberline can bring this project to a server of your own and start it there. Add one first.')}
        </p>
        <div className="git-release-actions">
          <Link href={settingsPath('servers')} className="btn btn-sm btn-primary">
            {t('Add a server')}
          </Link>
        </div>
      </section>
    );
  const edited = places.find((place) => place.id === editing);
  if (places.length === 0 || edited || editing === 'new')
    return (
      <section className="git-release">
        <h3>{edited ? edited.name : t('Where this project runs')}</h3>
        <PlaceForm
          key={editing}
          view={data}
          place={edited}
          projectId={projectId}
          onSaved={(view) => {
            setData(view);
            setEditing(undefined);
          }}
          onCancel={places.length > 0 ? () => setEditing(undefined) : undefined}
        />
      </section>
    );
  const serverOf = (place: Place) => servers.find((server) => server.id === place.serverId)?.name ?? '';
  return (
    <div className="deploy-places">
      <DeployNews places={places} />
      <div className="deploy-newest">
        <div>
          <h3>{t('Newest on {branch}', { branch })}</h3>
          <p>
            {next ? (
              <Commit {...next} />
            ) : (
              <span className="muted">{t('There is no commit on {branch} yet.', { branch })}</span>
            )}
          </p>
        </div>
        <button type="button" className="btn btn-sm" onClick={() => setEditing('new')}>
          {t('Add another place')}
        </button>
      </div>
      {places.map((place) => (
        <PlaceSection
          key={place.id}
          view={data}
          place={place}
          serverName={serverOf(place)}
          onAsk={setAsking}
          onEdit={() => setEditing(place.id)}
        />
      ))}
      {elsewhere.length > 0 && (
        <details>
          <summary>{t('Deploys to places that were removed')}</summary>
          <ul className="deploy-list">
            {elsewhere.map((deployment) => (
              <DeployRow key={deployment.id} deployment={deployment} />
            ))}
          </ul>
        </details>
      )}
      {asking && (
        <DeployDialog
          projectId={projectId}
          serverName={serverOf(asking.place)}
          {...asking}
          onClose={(started) => {
            setAsking(undefined);
            if (started) void refresh();
          }}
        />
      )}
    </div>
  );
}
