import type { SignIn } from '@emberline/protocol';
import { useState } from 'react';
import { api, errorMessage } from '../api';
import { useApi } from '../hooks/useApi';
import { dateLocale, t } from '../i18n';
import { deviceName } from '../push';
import { SettingRow } from './ui/SettingRow';

const SIGN_INS = '/api/auth/sessions';

/** The browsers that are signed in, each with a button that signs it out. */
export function SignInsList() {
  const query = useApi<SignIn[]>(SIGN_INS, 60_000);
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();

  const signOut = async (signIn: SignIn, name: string) => {
    if (!window.confirm(t('Sign out {name}? It needs the password to come back.', { name }))) return;
    setBusy(signIn.id);
    setError(undefined);
    try {
      query.setData(await api<SignIn[]>(`${SIGN_INS}/${signIn.id}`, 'DELETE'));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(undefined);
    }
  };

  return (
    <div className="sign-ins">
      <h3 id="sign-ins-title">{t('Devices')}</h3>
      {!query.data && query.error !== undefined && (
        <p className="form-error" role="alert">
          {t('Could not load the signed-in devices.')}{' '}
          <button type="button" className="btn btn-sm" onClick={() => void query.refresh()}>
            {t('Retry')}
          </button>
        </p>
      )}
      {query.data?.map((signIn) => {
        const name = signIn.userAgent ? deviceName(signIn.userAgent) : t('Unknown device');
        const since = new Date(signIn.createdAt).toLocaleString(dateLocale, {
          dateStyle: 'medium',
          timeStyle: 'short',
        });
        return (
          <SettingRow
            key={signIn.id}
            label={signIn.current ? t('{name} (this device)', { name }) : name}
            summary={
              signIn.address
                ? t('Signed in on {time} from {address}', { time: since, address: signIn.address })
                : t('Signed in on {time}', { time: since })
            }
            control={
              !signIn.current && (
                <button
                  type="button"
                  className="btn btn-sm"
                  aria-label={t('Sign out {name}, signed in on {time}', { name, time: since })}
                  disabled={busy !== undefined}
                  onClick={() => void signOut(signIn, name)}
                >
                  {busy === signIn.id ? t('Signing out…') : t('Sign out')}
                </button>
              )
            }
          />
        );
      })}
      {error && (
        <div className="said">
          <p className="form-error" role="alert">
            {error}
          </p>
        </div>
      )}
    </div>
  );
}
