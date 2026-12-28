import { appPageUrl, type AssistantMessage, type MainPreviewStatus, NO_APP } from '@emberline/protocol';
import { ExternalLink } from 'lucide-react';
import { useState } from 'react';
import { api, errorMessage } from '../../api';
import { copyText } from '../../clipboard';
import { useApi } from '../../hooks/useApi';
import { t, tServer } from '../../i18n';
import { CopyFallback } from '../CopyFallback';
import { Disclosure } from '../ui/Disclosure';

/** Emberline is open on the server's own computer, so the address leads nowhere from a phone. */
const onlyHere = (address: string) => /^https?:\/\/(?:localhost|127\.|\[::1\])/.test(address);

const appUrl = (projectId: string) => `/api/projects/${projectId}/preview`;

/** The project's app as it is now. Every card about the same app asks once. */
export const useApp = (projectId: string, docker = false) =>
  useApi<MainPreviewStatus>(`${appUrl(projectId)}${docker ? '' : '?app=1'}`, (data) =>
    data?.status === 'starting' ? 2_000 : 10_000,
  );

/** Where the app opens on any device, or why it does not run and what helps. */
export function AppStatus({
  message,
  projectId,
  path = '',
  problem,
  docker = false,
  onFixing,
}: {
  message: AssistantMessage;
  projectId: string;
  /** What to open first, such as `/api/time`. */
  path?: string | undefined;
  /** Why Emberline could not even try to start it. */
  problem?: string | null;
  /** The person asked for it in Docker: anything else is not what they wanted. */
  docker?: boolean;
  /** An agent was sent to look into it. */
  onFixing: () => void;
}) {
  const { data: app, error: unread, refresh } = useApp(projectId, docker);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [copied, setCopied] = useState(false);
  const [byHand, setByHand] = useState(false);
  const send = async (url: string, body: object = {}) => {
    setBusy(true);
    setError(undefined);
    try {
      await api(url, 'POST', body);
      await refresh();
      return true;
    } catch (e) {
      setError(errorMessage(e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const start = () => void send(`${appUrl(projectId)}/start`, docker ? { docker: true } : { app: true });
  const stop = (
    <button
      type="button"
      className="btn btn-sm btn-ghost"
      disabled={busy}
      onClick={() => void send(`${appUrl(projectId)}/stop`)}
    >
      {t('Stop')}
    </button>
  );
  const wrong = error && (
    <p className="form-error" role="alert">
      {error}
    </p>
  );
  if (!app)
    return <p className="muted small">{unread === undefined ? t('Loading…') : errorMessage(unread)}</p>;

  if (app.status === 'running' && app.url) {
    // The address the assistant named may not exist; one that is known to answer is better.
    const known = !app.pages || app.pages.endpoints.some((e) => e.method === 'GET' && e.path === path);
    const address = appPageUrl(app.url, path && known ? path : (app.pages?.path ?? path));
    return (
      <div className="assistant-app">
        <p role="status">
          {onlyHere(address)
            ? t(
                'The app runs. This address opens only on this computer. For your phone, open Emberline by the address of the server first.',
              )
            : t('The app runs. This address opens on every device in your network:')}
        </p>
        {(docker || app.kind === 'compose') && (
          <p className="muted small">
            {app.kind === 'compose' ? t('It runs in Docker.') : t('It runs without Docker now.')}
          </p>
        )}
        <a className="assistant-address" href={address} target="_blank" rel="noreferrer">
          {address}
        </a>
        <div className="assistant-card-actions">
          <a className="btn btn-sm btn-primary" href={address} target="_blank" rel="noreferrer">
            <ExternalLink className="icon" aria-hidden="true" />
            {t('Open')}
          </a>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() =>
              void copyText(address).then((ok) => {
                setCopied(ok);
                setByHand(!ok);
              })
            }
          >
            {copied ? t('Copied.') : t('Copy')}
          </button>
          {docker && app.kind !== 'compose' && (
            <button type="button" className="btn btn-sm" disabled={busy} onClick={start}>
              {t('Start in Docker')}
            </button>
          )}
          {stop}
        </div>
        {byHand && <CopyFallback text={address} what={t('address')} onClose={() => setByHand(false)} />}
        {wrong}
      </div>
    );
  }
  if (app.status === 'starting')
    return (
      <div className="assistant-app">
        <p role="status">
          {t('The app is starting. The first time takes a few minutes. Its address appears here.')}
        </p>
        <div className="assistant-card-actions">{stop}</div>
        {wrong}
      </div>
    );

  const reason = problem ?? (app.status === 'stopped' ? null : (app.error ?? app.unavailable));
  if (!reason)
    return (
      <div className="assistant-app">
        <p className="muted">{t('The app does not run now.')}</p>
        <div className="assistant-card-actions">
          <button type="button" className="btn btn-sm" disabled={busy} onClick={start}>
            {busy ? t('Starting…') : t('Start again')}
          </button>
        </div>
        {wrong}
      </div>
    );
  return (
    <div className="assistant-app">
      <p className="form-error" role="alert">
        {reason === NO_APP
          ? t('Emberline does not see how this app is started. An agent can set that up.')
          : t('The app could not start: {reason}', { reason: tServer(reason) })}
      </p>
      {app.logs && (
        <Disclosure label={t('What it printed last')}>
          <pre tabIndex={0}>{app.logs}</pre>
        </Disclosure>
      )}
      <div className="assistant-card-actions">
        {/* No agent can turn the Docker engine on. */}
        {(!app.unavailable || reason === NO_APP) && (
          <button
            type="button"
            className="btn btn-sm btn-primary"
            disabled={busy}
            onClick={() =>
              void send(`/api/assistant/messages/${message.id}/fix-app`, { projectId }).then(
                (ok) => ok && onFixing(),
              )
            }
          >
            {t('Let an agent fix it')}
          </button>
        )}
        <button type="button" className="btn btn-sm" disabled={busy} onClick={start}>
          {t('Try again')}
        </button>
      </div>
      {wrong}
    </div>
  );
}
