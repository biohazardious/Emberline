import type {
  NotificationProvider,
  NotificationSettingsView,
  TestNotificationResponse,
  UpdateNotificationSettingsBody,
} from '@emberline/protocol';
import { type FormEvent, useId, useState } from 'react';
import { api } from '../../../api';
import { isKept, keep, useKeptForm } from '../../../keptDrafts';
import { SettingRow } from '../../ui/SettingRow';
import { Switch } from '../../ui/Switch';
import { SettingsGroup } from '../fields';
import { useAct } from './useAct';
import { Select } from '../../ui/Select';
import { t } from '../../../i18n';

const ADDRESS_FORM = 'settings/notifications/address';

const NAMES: Record<NotificationProvider, string> = { ntfy: 'ntfy', webhook: t('Webhook') };

/** One ntfy topic or webhook that gets every message; it works on plain HTTP too. */
export function MessageAddress({
  settings,
  save,
}: {
  settings: NotificationSettingsView;
  save: (patch: UpdateNotificationSettingsBody) => Promise<boolean>;
}) {
  const [editing, setEditing] = useState(() => isKept(ADDRESS_FORM));
  const { act, busy, message } = useAct();
  const configured = Boolean(settings.url.trim());

  const test = () =>
    act(async () => {
      const sent = await api<TestNotificationResponse>('/api/notifications/test', 'POST', {});
      if (!sent.ok)
        throw new Error(t('The test did not arrive: {error}', { error: sent.error ?? t('unknown error') }));
      return t('Test delivered.');
    });

  const remove = () => {
    if (!window.confirm(t('Remove this address? Its token is deleted too.'))) return;
    void act(async () =>
      (await save({ enabled: false, url: '', token: null })) ? t('Address removed.') : null,
    );
  };

  return (
    <SettingsGroup
      title={t('ntfy or webhook')}
      help={t('ntfy is a free phone app that also works when Emberline runs on plain HTTP.')}
    >
      {configured && !editing && (
        <SettingRow
          label={NAMES[settings.provider]}
          summary={<span className="notify-address">{settings.url}</span>}
          control={
            <>
              <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void test()}>
                {t('Send a test')}
              </button>
              <button type="button" className="btn btn-sm" onClick={() => setEditing(true)}>
                {t('Change')}
              </button>
              <button type="button" className="btn btn-sm btn-ghost danger" disabled={busy} onClick={remove}>
                {t('Remove')}
              </button>
              <Switch
                checked={settings.enabled}
                onChange={(enabled) => void save({ enabled })}
                ariaLabel={t('Send to {NAMES}', { NAMES: NAMES[settings.provider] })}
              />
            </>
          }
        />
      )}
      {!configured && !editing && (
        <button type="button" className="btn btn-sm notify-add" onClick={() => setEditing(true)}>
          {t('Add an address')}
        </button>
      )}
      {editing && (
        <AddressForm
          settings={settings}
          busy={busy}
          onCancel={() => {
            keep(ADDRESS_FORM, null);
            setEditing(false);
          }}
          onSave={(patch) =>
            void act(async () => {
              if (!(await save(patch))) return null;
              keep(ADDRESS_FORM, null);
              setEditing(false);
              return t('Address saved.');
            })
          }
        />
      )}
      {message}
    </SettingsGroup>
  );
}

function AddressForm({
  settings,
  busy,
  onSave,
  onCancel,
}: {
  settings: NotificationSettingsView;
  busy: boolean;
  onSave: (patch: UpdateNotificationSettingsBody) => void;
  onCancel: () => void;
}) {
  const id = useId();
  const form = useKeptForm(ADDRESS_FORM, {
    provider: settings.provider,
    // The saved address is not sent back in full, so an empty field keeps it.
    url: '',
    baseUrl: settings.baseUrl || window.location.origin,
    forget: false,
  });
  const { provider, url, baseUrl, forget } = form.values;
  const [token, setToken] = useState('');
  /** Another service has another address. */
  const saved = Boolean(settings.url) && provider === settings.provider;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSave({
      enabled: true,
      provider,
      ...(url.trim() ? { url: url.trim() } : {}),
      baseUrl: baseUrl.trim(),
      // The stored token is never sent back, so a blank field keeps it.
      ...(token.trim() ? { token: token.trim() } : forget ? { token: null } : {}),
    });
  };

  return (
    <form className="form notify-form" onSubmit={submit}>
      <label htmlFor={`${id}-kind`}>{t('Service')}</label>
      <Select
        id={`${id}-kind`}
        className="input"
        value={provider}
        onChange={(chosen) => form.set({ provider: chosen as NotificationProvider })}
      >
        <option value="ntfy">{t('ntfy')}</option>
        <option value="webhook">{t('Webhook (Discord, Slack or your own)')}</option>
      </Select>
      <label htmlFor={`${id}-url`}>{provider === 'ntfy' ? t('Topic address') : t('Webhook address')}</label>
      <input
        id={`${id}-url`}
        type="url"
        className="input"
        required={!saved}
        placeholder={
          saved
            ? t('Saved. Leave empty to keep it.')
            : provider === 'ntfy'
              ? 'https://ntfy.sh/a-long-name-nobody-guesses'
              : 'https://discord.com/api/webhooks/…'
        }
        value={url}
        onChange={(e) => form.set({ url: e.target.value })}
      />
      <label htmlFor={`${id}-token`}>{t('Token, if it asks for one')}</label>
      <input
        id={`${id}-token`}
        type="password"
        autoComplete="new-password"
        className="input"
        placeholder={settings.tokenConfigured ? t('Saved. Leave empty to keep it.') : undefined}
        value={token}
        onChange={(e) => setToken(e.target.value)}
      />
      {settings.tokenConfigured && (
        <label className="review-checkbox-label">
          <input type="checkbox" checked={forget} onChange={(e) => form.set({ forget: e.target.checked })} />
          {t('Delete the saved token')}
        </label>
      )}
      <label htmlFor={`${id}-base`}>{t('Address of this Emberline')}</label>
      <input
        id={`${id}-base`}
        type="url"
        className="input"
        aria-describedby={`${id}-base-help`}
        value={baseUrl}
        onChange={(e) => form.set({ baseUrl: e.target.value })}
      />
      <p id={`${id}-base-help`} className="muted small">
        {t('Messages link to the run here, so use an address your phone can open.')}
      </p>
      <div className="form-actions">
        <button type="submit" className="btn btn-sm btn-primary" disabled={busy || (!saved && !url.trim())}>
          {t('Save')}
        </button>
        <button type="button" className="btn btn-sm" onClick={onCancel}>
          {t('Cancel')}
        </button>
      </div>
    </form>
  );
}
