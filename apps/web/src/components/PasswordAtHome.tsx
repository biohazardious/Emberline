import { type AtHome, INVALID_CODE, type SecondStepStatus } from '@emberline/protocol';
import { type FormEvent, useState } from 'react';
import { api, ApiRequestError, errorMessage } from '../api';
import { PasswordField } from '../auth';
import { useApi } from '../hooks/useApi';
import { t } from '../i18n';
import { CodeField } from './CodeField';
import { SettingRow } from './ui/SettingRow';

const AT_HOME = '/api/auth/at-home';

/** Whether a browser on the home network is asked for the password. Not to ask takes the password once more. */
export function PasswordAtHome() {
  const query = useApi<AtHome>(AT_HOME, 60_000);
  const secondStep = useApi<SecondStepStatus>('/api/auth/second-step', 60_000).data?.on === true;
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const label = t('Password on your own network');

  const save = async (ask: boolean) => {
    setBusy(true);
    setError(undefined);
    try {
      const body = ask ? { ask } : { ask, password, ...(secondStep ? { code } : {}) };
      query.setData(await api<AtHome>(AT_HOME, 'PUT', body));
      setOpen(false);
      setPassword('');
      setCode('');
    } catch (e) {
      setError(
        e instanceof ApiRequestError && e.status === 403 && e.code !== INVALID_CODE
          ? t('The current password is not correct.')
          : errorMessage(e),
      );
    }
    setBusy(false);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void save(false);
  };

  if (!query.data)
    return query.error ? (
      <SettingRow label={label} summary={<span className="form-error">{errorMessage(query.error)}</span>} />
    ) : null;
  const { ask } = query.data;
  return (
    <div className="second-step">
      <SettingRow
        label={label}
        summary={
          ask
            ? t('Asked for everywhere, also on your own network.')
            : t('Not asked for on your own network: every device there can open Emberline.')
        }
        control={
          !open && (
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy}
              onClick={() => (ask ? setOpen(true) : void save(true))}
            >
              {ask ? t('Do not ask there') : t('Ask again')}
            </button>
          )
        }
      />
      {open && (
        <form className="form account-form" onSubmit={submit}>
          <input type="text" name="username" autoComplete="username" value="admin" readOnly hidden />
          <p>
            {t(
              'Everyone on your network can then use Emberline like you: guests in your Wi-Fi, and any device there. Visitors from the internet still need the password. Leave it as it is when a reverse proxy brings visitors without saying where they come from.',
            )}
          </p>
          <PasswordField
            id="at-home-password"
            label={t('Current password')}
            value={password}
            onChange={setPassword}
            autoComplete="current-password"
            autoFocus
          />
          {secondStep && (
            <CodeField
              id="at-home-code"
              label={t('Code from the app, or a recovery code')}
              value={code}
              onChange={setCode}
            />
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
              disabled={busy || !password || (secondStep && !code.trim())}
            >
              {t('Do not ask there')}
            </button>
            <button type="button" className="btn" disabled={busy} onClick={() => setOpen(false)}>
              {t('Cancel')}
            </button>
          </div>
        </form>
      )}
      {!open && error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
