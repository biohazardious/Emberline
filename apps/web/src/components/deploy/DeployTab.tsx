import type { Deployment, DeployTarget, DeployView } from '@emberline/protocol';
import { type FormEvent, useState } from 'react';
import { Link } from 'wouter';
import { api, errorMessage } from '../../api';
import { deploymentText, isOpen } from '../../deployText';
import { useApi } from '../../hooks/useApi';
import { dateLocale, t } from '../../i18n';
import { SectionState } from '../SectionState';
import { settingsPath } from '../settings/sections';
import { Modal } from '../ui/Modal';
import { Select } from '../ui/Select';
import { DeploymentLogView } from './DeploymentLogView';
import './deploy.css';

const when = (iso: string) =>
  new Date(iso).toLocaleString(dateLocale, { dateStyle: 'medium', timeStyle: 'short' });

export const deployUrl = (projectId: string): string => `/api/projects/${projectId}/deploy`;

const Commit = ({ commit, subject }: { commit: string; subject: string }) => (
  <span className="deploy-commit">
    <code>{commit.slice(0, 8)}</code> {subject}
  </span>
);

function TargetForm({
  view,
  projectId,
  onSaved,
  onCancel,
}: {
  view: DeployView;
  projectId: string;
  onSaved: (view: DeployView) => void;
  onCancel?: () => void;
}) {
  const { servers, target, suggestedCommand } = view;
  const [serverId, setServerId] = useState(target?.serverId ?? servers[0]!.id);
  const [folder, setFolder] = useState(target?.folder ?? '');
  const [command, setCommand] = useState(target?.command ?? suggestedCommand);
  const [checkUrl, setCheckUrl] = useState(target?.checkUrl ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const save = async (next: DeployTarget | null) => {
    setBusy(true);
    setError(undefined);
    try {
      onSaved(await api<DeployView>(deployUrl(projectId), 'PUT', { target: next }));
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void save({ serverId, folder, command, checkUrl: checkUrl.trim() || null });
  };
  return (
    <form className="form" onSubmit={submit}>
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
        {target && (
          <button
            type="button"
            className="btn btn-sm btn-ghost danger"
            disabled={busy}
            onClick={() => {
              if (window.confirm(t('Forget this place? What runs on the server goes on.'))) void save(null);
            }}
          >
            {t('Do not deploy this project')}
          </button>
        )}
      </div>
    </form>
  );
}

/** Asks before the server changes, naming exactly what goes where. */
function DeployDialog({
  projectId,
  target,
  serverName,
  version,
  back,
  onClose,
}: {
  projectId: string;
  target: DeployTarget;
  serverName: string;
  version: { commit: string; subject: string };
  back: boolean;
  onClose: (started: boolean) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const { serverId, folder, command } = target;
  const deploy = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await api<Deployment>(`/api/projects/${projectId}/deployments`, 'POST', {
        commit: version.commit,
        serverId,
        folder,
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
          ? t('Go back to this version on {server}?', { server: serverName })
          : t('Deploy to {server}?', { server: serverName })
      }
      onClose={() => onClose(false)}
    >
      <p>
        <Commit {...version} />
      </p>
      <p className="muted small">
        {t('Into {folder}.', { folder })}{' '}
        {command ? (
          <>
            {t('Then this runs:')} <code>{command}</code>
          </>
        ) : (
          t('No command runs after that.')
        )}
      </p>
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

/** Git, Deploy: where the project runs, the newest version, and those from before. */
export function DeployTab({ projectId }: { projectId: string }) {
  const { data, error, loading, refresh, setData } = useApi<DeployView>(deployUrl(projectId), (view) =>
    view?.deployments.some(isOpen) ? 5_000 : 60_000,
  );
  const [editing, setEditing] = useState(false);
  const [asking, setAsking] = useState<{ version: { commit: string; subject: string }; back: boolean }>();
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
  const { servers, target, next, live, deployments, branch } = data;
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
  if (!target || editing)
    return (
      <section className="git-release">
        <h3>{t('Where this project runs')}</h3>
        <TargetForm
          view={data}
          projectId={projectId}
          onSaved={(view) => {
            setData(view);
            setEditing(false);
          }}
          onCancel={target ? () => setEditing(false) : undefined}
        />
      </section>
    );
  const serverName = servers.find((server) => server.id === target.serverId)?.name ?? '';
  const open = deployments.some(isOpen);
  const same = next !== null && live?.commit === next.commit;
  const earlier = new Set<string>();
  return (
    <section className="git-release">
      <div>
        <h3>{serverName}</h3>
        <p className="muted small mono">{target.folder}</p>
      </div>
      <div>
        <h3>{t('Runs now')}</h3>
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
      <div className="git-release-actions">
        <button
          type="button"
          className="btn btn-primary"
          disabled={!next || open}
          onClick={() => setAsking({ version: next!, back: false })}
        >
          {open ? t('Deploying…') : same ? t('Deploy again') : t('Deploy')}
        </button>
        <button type="button" className="btn btn-ghost" disabled={open} onClick={() => setEditing(true)}>
          {t('Change')}
        </button>
      </div>
      {deployments.length > 0 && (
        <div>
          <h3>{t('Deploys')}</h3>
          <ul className="deploy-list">
            {deployments.map((deployment) => {
              const { id, state, commit, serverName: there, createdAt } = deployment;
              // Each version once, and not the one that runs.
              const back =
                state === 'live' && there === serverName && commit !== live?.commit && !earlier.has(commit);
              if (back) earlier.add(commit);
              return (
                <li key={id} className="deploy-row">
                  <div className="deploy-row-head">
                    <Commit {...deployment} />
                    <span className="muted small">{when(createdAt)}</span>
                    {back && (
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        disabled={open}
                        onClick={() => setAsking({ version: deployment, back: true })}
                      >
                        {t('Go back to it')}
                      </button>
                    )}
                  </div>
                  <p
                    className={state === 'failed' ? 'form-error' : 'muted small'}
                    role={isOpen(deployment) ? 'status' : undefined}
                  >
                    {state === 'live'
                      ? t('Deployed to {server}.', { server: there })
                      : deploymentText(deployment)}
                  </p>
                  <DeploymentLogView deployment={deployment} />
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {asking && (
        <DeployDialog
          projectId={projectId}
          target={target}
          serverName={serverName}
          {...asking}
          onClose={(started) => {
            setAsking(undefined);
            if (started) void refresh();
          }}
        />
      )}
    </section>
  );
}
