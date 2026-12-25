import type { CertificatesResponse, TrustedCertificate } from '@emberline/protocol';
import { useRef } from 'react';
import { api } from '../../api';
import { certificateText } from '../../certificateFile';
import { useApi } from '../../hooks/useApi';
import { useKeptText } from '../../keptDrafts';
import { dateLocale, t } from '../../i18n';
import { ViewErrorBanner, ViewLoadingState } from '../ErrorBoundary';
import { SettingRow } from '../ui/SettingRow';
import { SettingsGroup } from './fields';
import { useAct } from './notifications/useAct';
import './settings-sections.css';

/** Who signed it and until when it holds. */
function about({ issuer, validTo, expired }: TrustedCertificate): string {
  const date = new Date(validTo).toLocaleDateString(dateLocale, { dateStyle: 'medium' });
  const until = expired ? t('Expired on {date}', { date }) : t('Valid until {date}', { date });
  return issuer ? `${t('Signed by {issuer}', { issuer })} · ${until}` : until;
}

/** The certificate authorities Emberline, its agents and the checks trust besides the public ones. */
export function CertificatesSection() {
  const query = useApi<CertificatesResponse>('/api/certificates', 30_000);
  const { act, busy, message } = useAct();
  const [kept, setPasted] = useKeptText('settings/certificates/new');
  const pasted = kept ?? '';
  const files = useRef<HTMLInputElement>(null);
  const { data } = query;
  if (!data)
    return query.error ? (
      <ViewErrorBanner
        label={t('Could not load the certificates')}
        error={query.error}
        onRetry={query.refresh}
      />
    ) : (
      <ViewLoadingState label={t('Loading the certificates…')} />
    );

  const add = (read: () => Promise<string>) =>
    act(async () => {
      await api('/api/certificates', 'POST', { pem: await read() });
      setPasted(null);
      await query.refresh();
      return t('Added. What starts from now on trusts it.');
    });
  const remove = ({ id, name }: TrustedCertificate) => {
    if (!window.confirm(t('Remove {name}? Servers it signed can then no longer be reached.', { name })))
      return;
    void act(async () => {
      await api(`/api/certificates/${id}`, 'DELETE');
      await query.refresh();
      return t('Certificate removed.');
    });
  };

  return (
    <SettingsGroup
      title={t('Certificates')}
      help={t(
        'For Git servers, package registries and model servers whose certificate was signed by an authority of your own. Emberline, the agents, their browser and the checks then trust it too.',
      )}
    >
      {data.certificates.length === 0 && (
        <p className="muted small">{t('Only the public authorities are trusted.')}</p>
      )}
      {data.certificates.map((certificate) => (
        <SettingRow
          key={certificate.id}
          label={certificate.name}
          summary={about(certificate)}
          control={
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              aria-label={t('Remove {name}', { name: certificate.name })}
              disabled={busy}
              onClick={() => remove(certificate)}
            >
              {t('Remove')}
            </button>
          }
        />
      ))}
      <div className="certificate-add">
        {data.pending && data.certificates.length > 0 && (
          <p className="form-error" role="status">
            {t(
              'The runner does not have these certificates yet. It gets them when it connects; if this stays, update its image.',
            )}
          </p>
        )}
        <label className="field">
          <span>{t('Certificate')}</span>
          <textarea
            className="input mono"
            rows={4}
            spellCheck={false}
            placeholder="-----BEGIN CERTIFICATE-----"
            value={pasted}
            onChange={(e) => setPasted(e.target.value, '')}
          />
        </label>
        <div className="settings-form-actions">
          <input
            ref={files}
            type="file"
            hidden
            multiple
            accept=".pem,.crt,.cer,.der"
            onChange={(e) => {
              const chosen = [...(e.target.files ?? [])];
              e.target.value = '';
              if (chosen.length > 0)
                void add(async () => (await Promise.all(chosen.map(certificateText))).join('\n'));
            }}
          />
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => files.current?.click()}>
            {t('Choose a file…')}
          </button>
          <button
            type="button"
            className="btn btn-sm"
            disabled={busy || !pasted.trim()}
            onClick={() => void add(async () => pasted)}
          >
            {t('Add')}
          </button>
        </div>
        {message}
      </div>
    </SettingsGroup>
  );
}
