import {
  INVALID_CODE,
  type SecondStepOffer,
  type SecondStepStatus,
  type SecondStepTurnedOn,
} from '@emberline/protocol';
import { type FormEvent, type ReactNode, useMemo, useState } from 'react';
import { encode } from 'uqr';
import { api, ApiRequestError, errorMessage } from '../api';
import { PasswordField } from '../auth';
import { useApi } from '../hooks/useApi';
import { dateLocale, t, tx } from '../i18n';
import { CodeField } from './CodeField';
import { CopyButton } from './ui/CopyButton';
import { SettingRow } from './ui/SettingRow';

const SECOND_STEP = '/api/auth/second-step';

type Doing =
  | { kind: 'password' }
  | { kind: 'app'; offer: SecondStepOffer }
  | { kind: 'saved'; codes: string[] }
  | { kind: 'off' };

/** The code of an authenticator app as a second step of the sign-in: turned on here, and off. */
export function SecondStep() {
  const query = useApi<SecondStepStatus>(SECOND_STEP, 60_000);
  const [doing, setDoing] = useState<Doing | null>(null);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const go = (next: Doing | null) => {
    setDoing(next);
    setPassword('');
    setCode('');
    setError(undefined);
  };
  const send = async (work: () => Promise<Doing | null>) => {
    setBusy(true);
    setError(undefined);
    try {
      go(await work());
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
    if (doing?.kind === 'password')
      void send(async () => ({
        kind: 'app',
        offer: await api<SecondStepOffer>(`${SECOND_STEP}/offer`, 'POST', { password }),
      }));
    if (doing?.kind === 'app')
      void send(async () => {
        const { status, recoveryCodes } = await api<SecondStepTurnedOn>(SECOND_STEP, 'POST', { code });
        query.setData(status);
        return { kind: 'saved', codes: recoveryCodes };
      });
    if (doing?.kind === 'off')
      void send(async () => {
        query.setData(await api<SecondStepStatus>(`${SECOND_STEP}/off`, 'POST', { password, code }));
        return null;
      });
  };

  const status = query.data;
  if (!status)
    return query.error ? (
      <SettingRow
        label={t('Second step at sign-in')}
        summary={<span className="form-error">{errorMessage(query.error)}</span>}
      />
    ) : null;

  const passwordField = (
    <PasswordField
      id="second-step-password"
      label={t('Current password')}
      value={password}
      onChange={setPassword}
      autoComplete="current-password"
      autoFocus
    />
  );
  const form = (children: ReactNode, action: string, ready: boolean) => (
    <form className="form account-form" onSubmit={submit}>
      <input type="text" name="username" autoComplete="username" value="admin" readOnly hidden />
      {children}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="actions">
        <button type="submit" className="btn btn-primary" disabled={busy || !ready}>
          {action}
        </button>
        <button type="button" className="btn" disabled={busy} onClick={() => go(null)}>
          {t('Cancel')}
        </button>
      </div>
    </form>
  );

  return (
    <div className="second-step">
      <SettingRow
        label={t('Second step at sign-in')}
        summary={
          status.on
            ? t('On since {day}, with {count} recovery codes left.', {
                day: new Date(status.since!).toLocaleDateString(dateLocale, { dateStyle: 'medium' }),
                count: status.recoveryCodesLeft,
              })
            : t('Off: the password alone signs in, and an authenticator app can add a code to it.')
        }
        control={
          !doing && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => go({ kind: status.on ? 'off' : 'password' })}
            >
              {status.on ? t('Turn off') : t('Turn on')}
            </button>
          )
        }
      />
      {doing?.kind === 'password' && form(passwordField, t('Continue'), password !== '')}
      {doing?.kind === 'app' &&
        form(
          <>
            <p>
              {t(
                'Scan this with an authenticator app on your phone, for example Google Authenticator, Microsoft Authenticator, Aegis or 2FAS.',
              )}
            </p>
            <QrCode text={doing.offer.uri} label={t('QR code for the authenticator app')} />
            <p className="muted small">
              {tx('On this phone? <link>Open it in the app</link>, or type this key there:', {
                link: <a href={doing.offer.uri} />,
              })}
            </p>
            <div className="auth-command">
              <code>{doing.offer.secret.match(/.{1,4}/g)!.join(' ')}</code>
              <CopyButton text={doing.offer.secret} label={t('Copy key')} />
            </div>
            <CodeField id="second-step-code" label={t('Code from the app')} value={code} onChange={setCode} />
          </>,
          t('Turn on'),
          code.trim() !== '',
        )}
      {doing?.kind === 'saved' && (
        <div className="account-form form" role="status">
          <p>
            <strong>{t('Keep these recovery codes.')}</strong>{' '}
            {t(
              'Each one signs you in once without the phone. They are shown only now. Other browsers were signed out.',
            )}
          </p>
          <div className="auth-command">
            <code className="recovery-codes">{doing.codes.join('\n')}</code>
            <CopyButton text={doing.codes.join('\n')} label={t('Copy codes')} />
          </div>
          <div>
            <button type="button" className="btn btn-primary" onClick={() => go(null)}>
              {t('I saved them')}
            </button>
          </div>
        </div>
      )}
      {doing?.kind === 'off' &&
        form(
          <>
            {passwordField}
            <CodeField
              id="second-step-code"
              label={t('Code from the app, or a recovery code')}
              value={code}
              onChange={setCode}
            />
          </>,
          t('Turn off'),
          password !== '' && code.trim() !== '',
        )}
    </div>
  );
}

/** Dark on light in every theme: many apps cannot read it the other way round. */
function QrCode({ text, label }: { text: string; label: string }) {
  const { size, path } = useMemo(() => {
    const qr = encode(text, { border: 3 });
    const squares = qr.data.flatMap((row, y) => row.flatMap((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : [])));
    return { size: qr.size, path: squares.join('') };
  }, [text]);
  return (
    <svg className="qr-code" viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label}>
      <path d={path} />
    </svg>
  );
}
