import type { HostKeyDetails } from '@emberline/protocol';
import { useState } from 'react';
import { Link } from 'wouter';
import { api, errorMessage } from '../api';
import { hostLabel, TRUSTED_HOSTS_HREF } from '../sshKeys';
import './project-settings-ux.css';
import { t, tx } from '../i18n';

/**
 * "Trust this host key?" for a server Emberline does not know (`host_key_unknown`): the fingerprint
 * to compare with what the server's admin publishes, and Trust. Never offered for a changed key.
 */
export function HostKeyTrust({
  hostKey,
  onTrusted,
  trustLabel = t('Trust this host key'),
  disabled = false,
}: {
  hostKey: HostKeyDetails;
  /** The key is stored; e.g. run the clone or the operation again. */
  onTrusted: () => void | Promise<void>;
  trustLabel?: string;
  disabled?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const trust = async () => {
    setBusy(true);
    setError(null);
    try {
      await api('/api/ssh-host-keys', 'POST', {
        host: hostKey.host,
        port: hostKey.port,
        keyType: hostKey.keyType,
        key: hostKey.key,
        fingerprint: hostKey.fingerprint,
      });
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
      return;
    }
    setBusy(false);
    await onTrusted();
  };
  return (
    <div className="host-key-trust banner banner-warn">
      <p>
        <strong>
          {tx('Trust this host key ({fingerprint})?', {
            fingerprint: <span className="mono">{hostKey.fingerprint}</span>,
          })}
        </strong>
      </p>
      <p className="small">
        {tx(
          "{hostLabel} offers a {keyType} key. Compare it with the fingerprint the server's admin publishes and trust it only if they match.",
          {
            hostLabel: <span className="mono">{hostLabel(hostKey)}</span>,
            keyType: <span className="mono">{hostKey.keyType}</span>,
          },
        )}
      </p>
      <div className="actions">
        <button
          type="button"
          className="btn btn-sm btn-primary"
          disabled={busy || disabled}
          onClick={() => void trust()}
        >
          {busy ? t('Trusting…') : trustLabel}
        </button>
      </div>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * A server whose host key differs from the one Emberline knows (`host_key_changed`): what it may
 * mean and where the old key is removed. No way to trust it from here. The offered key may be absent.
 */
export function HostKeyChangedNote({
  hostKey,
  newTab = false,
}: {
  hostKey: HostKeyDetails | null | undefined;
  /** Open Settings in a new tab (from the wizard, which must stay open). */
  newTab?: boolean;
}) {
  const where = t('Settings → Git accounts → Trusted host keys');
  const trustedHosts = newTab ? (
    <a href={TRUSTED_HOSTS_HREF} target="_blank" rel="noreferrer">
      {where}
    </a>
  ) : (
    <Link href={TRUSTED_HOSTS_HREF}>{where}</Link>
  );
  return (
    <div className="banner banner-error host-key-changed">
      <p>
        <strong>
          {hostKey ? (
            <>
              {tx("The server's host key is not the one Emberline knows for {hostLabel}.", {
                hostLabel: <span className="mono">{hostLabel(hostKey)}</span>,
              })}
            </>
          ) : (
            <>{t("The server's host key is not the one Emberline knows.")}</>
          )}
        </strong>
      </p>
      {hostKey && (
        <p className="small">
          {tx('It now offers {fingerprint} ({keyType}).', {
            fingerprint: <span className="mono">{hostKey.fingerprint}</span>,
            keyType: hostKey.keyType,
          })}
        </p>
      )}
      <p className="small">
        {tx(
          "Verify with the server's admin. If the key was replaced, remove the old one in {trustedHosts} and try again.",
          { trustedHosts },
        )}
      </p>
    </div>
  );
}
