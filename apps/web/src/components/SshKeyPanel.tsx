import type { SshKeyResponse, TrustedHostKey, TrustedHostKeysResponse } from '@emberline/protocol';
import { useIsFetching } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { api, errorMessage } from '../api';
import { anchorScrollDue } from '../containerPreviewSetup';
import { type Feedback, feedbackFor } from '../forgeAccounts';
import { asSentence } from '../sentence';
import { useApi } from '../hooks/useApi';
import { createdText, hostLabel, SHARED_KEY_HINT } from '../sshKeys';
import './settings/settings-panels.css';
import { SshKeyLine } from './SshKeyLine';
import { Disclosure } from './ui/Disclosure';
import { HelpHint } from './ui/HelpHint';
import { t, tx } from '../i18n';

const NEW_KEY_QUESTION = t(
  'Make a new shared key? The current key stops working at once: remove its public key from GitHub, GitLab or your server and add the new one.',
);
const DELETE_QUESTION = t(
  'Delete the shared key? Projects that use it cannot reach their ssh repositories until you create a key. Also remove its public key from GitHub, GitLab or your server.',
);

/** Settings → Git accounts: Emberline's shared key (the private half stays in core) and the host keys a person trusted. */
export function SshKeyPanel() {
  const shared = useApi<SshKeyResponse>('/api/ssh-key', 60_000);
  const hosts = useApi<TrustedHostKeysResponse>('/api/ssh-host-keys', 60_000);
  const [busy, setBusy] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const key = shared.data?.key ?? null;

  // Links from errors land on the trusted hosts (TRUSTED_HOSTS_HREF): wouter does not scroll to a hash.
  const hostsRef = useRef<HTMLElement>(null);
  const fetching = useIsFetching();
  const scrolled = useRef(false);
  useEffect(() => {
    if (
      !anchorScrollDue({
        scrolled: scrolled.current,
        shown: hosts.data !== undefined,
        fetching,
        hash: window.location.hash,
        anchor: 'trusted-host-keys',
      })
    )
      return;
    scrolled.current = true;
    hostsRef.current?.scrollIntoView({ block: 'start' });
  }, [fetching, hosts.data]);

  const run = async (scope: string, fn: () => Promise<unknown>, done: string, after: () => Promise<void>) => {
    setBusy(scope);
    setFeedback(null);
    try {
      await fn();
      setFeedback({ scope, ok: true, text: done });
    } catch (err) {
      setFeedback({ scope, ok: false, text: asSentence(errorMessage(err)) });
    } finally {
      await after();
      setBusy(null);
    }
  };

  const generate = (replacing: boolean) => {
    if (replacing && !window.confirm(NEW_KEY_QUESTION)) return;
    void run(
      'key',
      () => api<SshKeyResponse>('/api/ssh-key', 'POST'),
      replacing
        ? t('New key made. Remove the old public key from your forge or server and add this one.')
        : t('Key made. Add its public key where your repositories are.'),
      shared.refresh,
    );
  };

  const remove = () => {
    if (!window.confirm(DELETE_QUESTION)) return;
    void run('key', () => api('/api/ssh-key', 'DELETE'), t('The shared key was deleted.'), shared.refresh);
  };

  const removeHost = (h: TrustedHostKey) => {
    if (
      !window.confirm(
        t(
          'Remove the trusted host key of {hostLabel}? Emberline then shows its fingerprint again and asks before it connects.',
          { hostLabel: hostLabel(h) },
        ),
      )
    )
      return;
    void run(
      'hosts',
      () => api('/api/ssh-host-keys', 'DELETE', { host: h.host, port: h.port, keyType: h.keyType }),
      t('{hostLabel}: host key removed.', { hostLabel: hostLabel(h) }),
      hosts.refresh,
    );
  };

  // Both regions are always in the page, so a screen reader announces a result put into one.
  const show = (scope: string) => {
    const mine = feedbackFor(feedback, scope);
    return (
      <>
        <p className="form-error" role="alert">
          {mine.alert}
        </p>
        <p className="muted small" role="status">
          {mine.status}
        </p>
      </>
    );
  };

  return (
    <section className="panel settings-panel ssh-key-panel" id="ssh-key" aria-labelledby="ssh-key-title">
      <header className="settings-panel-head">
        <div className="settings-panel-title-group">
          <div className="settings-panel-heading-row">
            <h2 id="ssh-key-title">{t('SSH key')}</h2>
            <HelpHint topic={t('SSH key')}>
              {tx(
                "Emberline reaches SSH repositories (such as <span>git@github.com:you/app.git</span>) with its own key. The private key stays in Emberline's core: agents never see it.",
                { span: <span className="mono" /> },
              )}
            </HelpHint>
          </div>
          <p className="muted">{t('Shared key for SSH repositories.')}</p>
        </div>
      </header>
      {shared.error !== undefined && !shared.data && (
        <p className="form-error" role="alert">
          {t('Could not load the SSH key: {error}', { error: errorMessage(shared.error) })}{' '}
          <button type="button" className="btn btn-sm" onClick={() => void shared.refresh()}>
            {t('Retry')}
          </button>
        </p>
      )}
      {shared.data && !key && (
        <div className="ssh-key-empty">
          <p>{t('Emberline has no SSH key yet.')}</p>
          <div className="actions">
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={busy !== null}
              onClick={() => generate(false)}
            >
              {busy === 'key' ? t('Creating…') : t('Create a key')}
            </button>
          </div>
        </div>
      )}
      {key && (
        <div className="ssh-key-shown">
          <p className="ssh-key-meta">
            <strong>{t('Emberline SSH key')}</strong>
            <span className="muted small mono">
              {t('{algorithm}, created {createdText}', {
                algorithm: key.algorithm,
                createdText: createdText(key.createdAt),
              })}
            </span>
            <span className="muted small mono">
              {t('Fingerprint {fingerprint}', { fingerprint: key.fingerprint })}
            </span>
          </p>
          <SshKeyLine publicKey={key.publicKey}>
            <button
              type="button"
              className="btn btn-sm btn-ghost danger"
              disabled={busy !== null}
              onClick={() => generate(true)}
            >
              {busy === 'key' ? t('Working…') : t('Replace key')}
            </button>
            <button
              type="button"
              className="btn btn-sm btn-ghost danger"
              disabled={busy !== null}
              onClick={remove}
            >
              {t('Delete')}
            </button>
          </SshKeyLine>
          <Disclosure label={t('Where to add this key')}>{SHARED_KEY_HINT}</Disclosure>
        </div>
      )}
      {show('key')}

      <section
        className="ssh-host-keys"
        id="trusted-host-keys"
        ref={hostsRef}
        aria-labelledby="ssh-hosts-title"
      >
        <div className="settings-panel-heading-row">
          <h3 id="ssh-hosts-title">{t('Trusted host keys')}</h3>
          <HelpHint topic={t('trusted host keys')}>
            {t(
              "Servers whose host key you trusted after comparing its fingerprint. GitHub, GitLab and Bitbucket are known to Emberline already. When a server's key changes, Emberline refuses to connect until you remove the old key here.",
            )}
          </HelpHint>
        </div>
        {hosts.error !== undefined && !hosts.data && (
          <p className="form-error" role="alert">
            {t('Could not load the trusted host keys: {error}', { error: errorMessage(hosts.error) })}{' '}
            <button type="button" className="btn btn-sm" onClick={() => void hosts.refresh()}>
              {t('Retry')}
            </button>
          </p>
        )}
        {hosts.data && hosts.data.hosts.length === 0 && <p className="muted">{t('No trusted host keys.')}</p>}
        <ul className="forge-account-list">
          {hosts.data?.hosts.map((h) => (
            <li key={`${h.host}:${h.port}:${h.keyType}`} className="forge-account-row">
              <div className="forge-account-main">
                <span className="mono">{hostLabel(h)}</span>
                <span className="badge badge-soft">{h.keyType}</span>
                <p className="muted small mono">
                  {t('{fingerprint}, trusted {createdText}', {
                    fingerprint: h.fingerprint,
                    createdText: createdText(h.trustedAt),
                  })}
                </p>
              </div>
              <div className="actions">
                <button
                  type="button"
                  className="btn btn-sm btn-ghost danger"
                  disabled={busy !== null}
                  onClick={() => removeHost(h)}
                >
                  {t('Remove')}
                </button>
              </div>
            </li>
          ))}
        </ul>
        {show('hosts')}
      </section>
    </section>
  );
}
