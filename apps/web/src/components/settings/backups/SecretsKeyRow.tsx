import type { SecondStepStatus, SecretsKeyResponse } from '@emberline/protocol';
import { type FormEvent, useState } from 'react';
import { api, ApiRequestError, errorMessage } from '../../../api';
import { PasswordField } from '../../../auth';
import { useApi } from '../../../hooks/useApi';
import { t } from '../../../i18n';
import { CodeField } from '../../CodeField';
import { SettingRow } from '../../ui/SettingRow';

function saveAs(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/octet-stream' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

/** The key a backup's saved tokens need, for keeping somewhere else. It asks who is there once more. */
export function SecretsKeyRow() {
  const [asking, setAsking] = useState(false);
  const secondStep = useApi<SecondStepStatus>('/api/auth/second-step', false, asking);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState(false);
  const withCode = secondStep.data?.on ?? false;

  const close = () => {
    setAsking(false);
    setPassword('');
    setCode('');
    setError(undefined);
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const { key } = await api<SecretsKeyResponse>('/api/auth/secrets-key', 'POST', {
        password,
        ...(withCode && { code }),
      });
      saveAs('emberline-secrets.key', `${key}\n`);
      setSaved(true);
      close();
    } catch (e) {
      setError(
        e instanceof ApiRequestError && e.code === 'invalid_password'
          ? t('The current password is not correct.')
          : errorMessage(e),
      );
    }
    setBusy(false);
  };

  return (
    <div>
      <SettingRow
        label={t('Secrets key')}
        summary={
          saved
            ? t('Downloaded. Keep it apart from the backups, for example in a password manager.')
            : t(
                'Saved tokens and keys are encrypted in a backup, and only this key opens them. It is not in the backup: keep a copy somewhere else.',
              )
        }
        control={
          !asking && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setSaved(false);
                setAsking(true);
              }}
            >
              {t('Download…')}
            </button>
          )
        }
      />
      {asking && (
        <form className="form account-form" onSubmit={(event) => void submit(event)}>
          <input type="text" name="username" autoComplete="username" value="admin" readOnly hidden />
          <PasswordField
            id="secrets-key-password"
            label={t('Current password')}
            value={password}
            onChange={setPassword}
            autoComplete="current-password"
            autoFocus
          />
          {withCode && (
            <CodeField
              id="secrets-key-code"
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
              disabled={busy || password === '' || !secondStep.data || (withCode && code.trim() === '')}
            >
              {t('Download')}
            </button>
            <button type="button" className="btn" disabled={busy} onClick={close}>
              {t('Cancel')}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
