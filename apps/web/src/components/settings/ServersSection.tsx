import type { DeployServer, DeployServerCheck } from '@emberline/protocol';
import { type FormEvent, useState } from 'react';
import { api } from '../../api';
import { useApi } from '../../hooks/useApi';
import { isKept, keep, useKeptForm } from '../../keptDrafts';
import { t, tServer } from '../../i18n';
import { ViewErrorBanner, ViewLoadingState } from '../ErrorBoundary';
import { SshKeyLine } from '../SshKeyLine';
import '../deploy/deploy.css';
import { useAct } from './notifications/useAct';
import './settings-panels.css';

const URL = '/api/deploy/servers';

/** Where what is typed for a server, or for a new one, is kept. */
const serverForm = (id = 'new') => `settings/servers/${id}`;

type Fields = Pick<DeployServer, 'name' | 'host' | 'port' | 'user'>;

function ServerForm({
  server,
  busy,
  onSave,
  onCancel,
}: {
  server?: DeployServer;
  busy: boolean;
  onSave: (fields: Fields) => void;
  onCancel?: () => void;
}) {
  const form = useKeptForm(serverForm(server?.id), {
    name: server?.name ?? '',
    host: server?.host ?? '',
    port: String(server?.port ?? 22),
    user: server?.user ?? '',
  });
  const { name, host, port, user } = form.values;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSave({ name, host, port: Number(port), user });
  };
  const text = { type: 'text', className: 'input', required: true, autoComplete: 'off', spellCheck: false };
  return (
    <form className="form settings-subform" onSubmit={submit}>
      <div className="server-fields">
        <label className="field">
          {t('Name')}
          <input
            {...text}
            maxLength={80}
            placeholder={t('Home server')}
            value={name}
            onChange={(e) => form.set({ name: e.target.value })}
          />
        </label>
        <label className="field">
          {t('User')}
          <input
            {...text}
            autoCapitalize="none"
            maxLength={64}
            placeholder="deploy"
            value={user}
            onChange={(e) => form.set({ user: e.target.value })}
          />
        </label>
      </div>
      <div className="server-fields">
        <label className="field">
          {t('Address')}
          <input
            {...text}
            autoCapitalize="none"
            inputMode="url"
            maxLength={253}
            placeholder="192.168.1.20"
            value={host}
            onChange={(e) => form.set({ host: e.target.value })}
          />
        </label>
        <label className="field">
          {t('SSH port')}
          <input
            type="number"
            className="input"
            required
            min={1}
            max={65_535}
            value={port}
            onChange={(e) => form.set({ port: e.target.value })}
          />
        </label>
      </div>
      <div className="form-actions">
        <button type="submit" className="btn btn-sm btn-primary" disabled={busy}>
          {server ? t('Save') : t('Add server')}
        </button>
        {onCancel && (
          <button type="button" className="btn btn-sm btn-ghost" onClick={onCancel}>
            {t('Cancel')}
          </button>
        )}
      </div>
    </form>
  );
}

/** What a look at the server found, and what the person does next. */
function CheckResult({
  check,
  trusted,
  busy,
  onTrust,
}: {
  check: DeployServerCheck;
  trusted: string | null;
  busy: boolean;
  onTrust: () => void;
}) {
  const { state, hostKey, detail, compose } = check;
  if (state === 'ready')
    return (
      <p role="status">
        {t('Ready to deploy.')}{' '}
        <span className="muted">
          {compose
            ? t('Docker Compose works for this user.')
            : t('Docker Compose does not work for this user. You only need it when your command uses it.')}
        </span>
      </p>
    );
  if ((state === 'unknown_host' || state === 'changed_host') && hostKey)
    return (
      <div className={`banner ${state === 'changed_host' ? 'banner-error' : 'banner-warn'}`} role="alert">
        <p>
          {state === 'changed_host'
            ? t(
                'The server shows another key than the one you trusted. That is normal after a new installation. Otherwise another machine may stand in its place.',
              )
            : t('Is this your server? Emberline sends nothing to it until you say so.')}
        </p>
        <p className="mono">{hostKey.fingerprint}</p>
        {trusted && (
          <p className="small">
            {t('Before:')} <span className="mono">{trusted}</span>
          </p>
        )}
        <p className="small">
          {t('To compare it, run this on the server:')}{' '}
          <code>ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub</code>
        </p>
        <button type="button" className="btn btn-sm" disabled={busy} onClick={onTrust}>
          {state === 'changed_host' ? t('Trust the new key') : t('Yes, trust it')}
        </button>
      </div>
    );
  return (
    <p className="form-error" role="alert">
      {state === 'missing_tools'
        ? t('These programs are missing on the server: {programs}', { programs: detail ?? '' })
        : detail && tServer(detail)}
    </p>
  );
}

function ServerRow({ server, onChanged }: { server: DeployServer; onChanged: () => Promise<void> }) {
  const { act, busy, message } = useAct();
  const [editing, setEditing] = useState(() => isKept(serverForm(server.id)));
  const close = () => {
    keep(serverForm(server.id), null);
    setEditing(false);
  };
  const [check, setCheck] = useState<DeployServerCheck>();
  const [showKey, setShowKey] = useState(server.hostKey === null);
  const url = `${URL}/${server.id}`;
  const { name, host, port, user, publicKey, projects } = server;

  const look = () =>
    act(async () => {
      setCheck(undefined);
      const found = await api<DeployServerCheck>(`${url}/check`, 'POST');
      setCheck(found);
      if (found.state === 'refused') setShowKey(true);
      return null;
    });
  const trust = ({ hostKey }: DeployServerCheck) =>
    act(async () => {
      const { keyType, key } = hostKey!;
      const found = await api<DeployServerCheck>(`${url}/trust`, 'POST', { keyType, key });
      setCheck(found);
      setShowKey(found.state === 'refused');
      await onChanged();
      return null;
    });
  const renew = () => {
    if (
      publicKey &&
      !window.confirm(
        t('Make a new key for {name}? The old one stops working at once: add the new line on the server.', {
          name,
        }),
      )
    )
      return;
    void act(async () => {
      await api(`${url}/key`, 'POST');
      setCheck(undefined);
      await onChanged();
      return t('New key made. Replace the old line on the server with this one.');
    });
  };
  const remove = () => {
    const ask = [
      ...(projects.length > 0
        ? [t('These projects are deployed there: {projects}', { projects: projects.join(', ') })]
        : []),
      t('Remove {name}? What runs on it goes on.', { name }),
    ].join('\n\n');
    if (!window.confirm(ask)) return;
    void act(async () => {
      await api(url, 'DELETE');
      keep(serverForm(server.id), null);
      await onChanged();
      return null;
    });
  };

  return (
    <li className="server-row">
      <div className="server-head">
        <div>
          <strong>{name}</strong>
          <p className="muted small mono">
            {user}@{host}
            {port === 22 ? '' : `:${port}`}
          </p>
          {projects.length > 0 && (
            <p className="muted small">{t('Projects: {projects}', { projects: projects.join(', ') })}</p>
          )}
        </div>
        <div className="actions">
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void look()}>
            {busy ? t('Checking…') : t('Check')}
          </button>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            aria-expanded={showKey}
            onClick={() => setShowKey(!showKey)}
          >
            {t('Key')}
          </button>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            aria-expanded={editing}
            onClick={() => (editing ? close() : setEditing(true))}
          >
            {t('Edit')}
          </button>
          <button type="button" className="btn btn-sm btn-ghost danger" disabled={busy} onClick={remove}>
            {t('Remove')}
          </button>
        </div>
      </div>
      {showKey && (
        <div className="server-key">
          {publicKey ? (
            <>
              <p className="muted small">
                {t(
                  'Add this line to ~/.ssh/authorized_keys of {user} on the server (on TrueNAS: Credentials, Users, Authorized Keys). Then press Check.',
                  { user },
                )}
              </p>
              <SshKeyLine publicKey={publicKey}>
                <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={renew}>
                  {t('Make a new key')}
                </button>
              </SshKeyLine>
            </>
          ) : (
            <p>
              {t('The key for this server was lost.')}{' '}
              <button type="button" className="btn btn-sm" disabled={busy} onClick={renew}>
                {t('Make a new key')}
              </button>
            </p>
          )}
        </div>
      )}
      {editing && (
        <ServerForm
          server={server}
          busy={busy}
          onCancel={close}
          onSave={(fields) =>
            void act(async () => {
              await api(url, 'PATCH', fields);
              setCheck(undefined);
              await onChanged();
              close();
              return t('Saved.');
            })
          }
        />
      )}
      {check && (
        <CheckResult
          check={check}
          trusted={server.hostKey?.fingerprint ?? null}
          busy={busy}
          onTrust={() => void trust(check)}
        />
      )}
      {message}
    </li>
  );
}

/** The person's own servers, which projects are deployed to. */
export function ServersSection() {
  const { data: servers, error, refresh } = useApi<DeployServer[]>(URL, 60_000);
  const { act, busy, message } = useAct();
  const [adding, setAdding] = useState(() => isKept(serverForm()));
  const closeNew = () => {
    keep(serverForm(), null);
    setAdding(false);
  };
  if (!servers)
    return error ? (
      <ViewErrorBanner label={t('Could not load the servers')} error={error} onRetry={refresh} />
    ) : (
      <ViewLoadingState label={t('Loading the servers…')} />
    );
  const open = adding || servers.length === 0;
  return (
    <section className="panel settings-panel" aria-labelledby="servers-title">
      <header className="settings-panel-head">
        <div className="settings-panel-title-group">
          <h2 id="servers-title">{t('Your servers')}</h2>
          <p className="muted">
            {t(
              'Emberline signs in over SSH with a key of its own for each server. Addresses, users and keys stay in Emberline: agents and the assistant never see them.',
            )}
          </p>
        </div>
        {servers.length > 0 && (
          <div className="actions">
            <button
              type="button"
              className="btn btn-sm"
              aria-expanded={adding}
              onClick={() => (adding ? closeNew() : setAdding(true))}
            >
              {adding ? t('Cancel') : t('Add server')}
            </button>
          </div>
        )}
      </header>
      {open && (
        <ServerForm
          busy={busy}
          onSave={(fields) =>
            void act(async () => {
              await api<DeployServer>(URL, 'POST', fields);
              await refresh();
              closeNew();
              return null;
            })
          }
        />
      )}
      {message}
      <ul className="server-list">
        {servers.map((server) => (
          <ServerRow key={server.id} server={server} onChanged={refresh} />
        ))}
      </ul>
    </section>
  );
}
