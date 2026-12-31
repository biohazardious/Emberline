import {
  MIN_PREVIEW_PASSWORD_LENGTH,
  type PreviewPasswordStatus,
  type SetPreviewPasswordBody,
} from '@emberline/protocol';
import { type FormEvent, useState } from 'react';
import { api, errorMessage } from '../api';
import { PasswordField } from '../auth';
import { useApi } from '../hooks/useApi';
import { t } from '../i18n';
import { saySaved } from '../savedNotice';
import { SettingRow } from './ui/SettingRow';

const URL = '/api/preview-password';

/** One password for the previews of all projects: set here, changed, and turned off. */
export function PreviewPassword() {
  const query = useApi<PreviewPasswordStatus>(URL, 60_000);
  const [doing, setDoing] = useState<'set' | 'off' | null>(null);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const status = query.data;

  const go = (next: typeof doing) => {
    setDoing(next);
    setPassword('');
    setError(undefined);
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const body: SetPreviewPasswordBody = { password: doing === 'off' ? null : password };
      query.setData(await api<PreviewPasswordStatus>(URL, 'PUT', body));
      go(null);
      saySaved();
    } catch (e) {
      setError(errorMessage(e));
      // It may be saved all the same.
      void query.refresh();
    }
    setBusy(false);
  };

  if (!status)
    return query.error ? (
      <SettingRow
        label={t('Password for previews')}
        summary={<span className="form-error">{errorMessage(query.error)}</span>}
      />
    ) : null;

  return (
    <div className="second-step">
      <SettingRow
        label={t('Password for previews')}
        summary={
          status.on
            ? t(
                'On: the running apps of your projects ask for it. Where you are signed in here, they do not ask.',
              )
            : t('Off: whoever reaches a preview port in your network can open the app that runs there.')
        }
        control={
          !doing && (
            <span className="actions">
              <button type="button" className="btn btn-sm" onClick={() => go('set')}>
                {status.on ? t('Change') : t('Turn on')}
              </button>
              {status.on && (
                <button type="button" className="btn btn-sm" onClick={() => go('off')}>
                  {t('Turn off')}
                </button>
              )}
            </span>
          )
        }
      />
      {status.on && !status.guarded && (
        <p className="field-warn small">
          {t('The runner does not ask for it yet, so no preview starts. Update the runner if this stays.')}
        </p>
      )}
      {status.openPorts.length > 0 && (
        <p className="field-warn small">
          {t('Another program in the runner uses these ports, and they have no password: {ports}', {
            ports: status.openPorts.join(', '),
          })}
        </p>
      )}
      {doing && (
        <form className="form account-form" onSubmit={(e) => void submit(e)}>
          {doing === 'set' && (
            <PasswordField
              id="preview-password"
              label={t('New password for previews')}
              value={password}
              onChange={setPassword}
              autoComplete="new-password"
              minLength={MIN_PREVIEW_PASSWORD_LENGTH}
              autoFocus
            />
          )}
          {(doing === 'off' || !status.on) && (
            <p>{t('Previews that run now are stopped. Start them again after that.')}</p>
          )}
          {doing === 'set' && (
            <p className="muted small">
              {t(
                'At least {n} characters. Choose another one than for Emberline, so that you can give it to someone who should only see an app.',
                { n: MIN_PREVIEW_PASSWORD_LENGTH },
              )}
            </p>
          )}
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <div className="actions">
            <button
              type="submit"
              className="btn btn-primary"
              disabled={busy || (doing === 'set' && password.length < MIN_PREVIEW_PASSWORD_LENGTH)}
            >
              {doing === 'off' ? t('Turn off') : status.on ? t('Change') : t('Turn on')}
            </button>
            <button type="button" className="btn" disabled={busy} onClick={() => go(null)}>
              {t('Cancel')}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
