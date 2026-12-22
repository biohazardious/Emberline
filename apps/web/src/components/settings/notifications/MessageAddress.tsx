import type {
  NotificationProvider,
  NotificationSettingsView,
  TestNotificationResponse,
  UpdateNotificationSettingsBody,
} from '@emberline/protocol';
import { type FormEvent, useId, useState } from 'react';
import { api } from '../../../api';
import { SettingRow } from '../../ui/SettingRow';
import { Switch } from '../../ui/Switch';
import { SettingsGroup } from '../fields';
import { useAct } from './useAct';

const NAMES: Record<NotificationProvider, string> = { ntfy: 'ntfy', webhook: 'Webhook' };

/** One ntfy topic or webhook that gets every message; it works on plain HTTP too. */
export function MessageAddress({
  settings,
  save,
}: {
  settings: NotificationSettingsView;
  save: (patch: UpdateNotificationSettingsBody) => Promise<boolean>;
}) {
  const [editing, setEditing] = useState(false);
  const { act, busy, message } = useAct();
  const configured = Boolean(settings.url.trim());

  const test = () =>
    act(async () => {
      const sent = await api<TestNotificationResponse>('/api/notifications/test', 'POST', {});
      if (!sent.ok) throw new Error(`The test did not arrive: ${sent.error ?? 'unknown error'}`);
      return 'Test delivered.';
    });

  const remove = () => {
    if (!window.confirm('Remove this address? Its token is deleted too.')) return;
    void act(async () =>
      (await save({ enabled: false, url: '', token: null })) ? 'Address removed.' : null,
    );
  };

  return (
    <SettingsGroup
      title="ntfy or webhook"
      help="ntfy is a free phone app that also works when Emberline runs on plain HTTP."
    >
      {configured && !editing && (
        <SettingRow
          label={NAMES[settings.provider]}
          summary={<span className="notify-address">{settings.url}</span>}
          control={
            <>
              <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void test()}>
                Send a test
              </button>
              <button type="button" className="btn btn-sm" onClick={() => setEditing(true)}>
                Change
              </button>
              <button type="button" className="btn btn-sm btn-ghost danger" disabled={busy} onClick={remove}>
                Remove
              </button>
              <Switch
                checked={settings.enabled}
                onChange={(enabled) => void save({ enabled })}
                ariaLabel={`Send to ${NAMES[settings.provider]}`}
              />
            </>
          }
        />
      )}
      {!configured && !editing && (
        <button type="button" className="btn btn-sm notify-add" onClick={() => setEditing(true)}>
          Add an address
        </button>
      )}
      {editing && (
        <AddressForm
          settings={settings}
          busy={busy}
          onCancel={() => setEditing(false)}
          onSave={(patch) =>
            void act(async () => {
              if (!(await save(patch))) return null;
              setEditing(false);
              return 'Address saved.';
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
  const [provider, setProvider] = useState(settings.provider);
  const [url, setUrl] = useState(settings.url);
  const [token, setToken] = useState('');
  const [baseUrl, setBaseUrl] = useState(settings.baseUrl || window.location.origin);
  const [forget, setForget] = useState(false);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSave({
      enabled: true,
      provider,
      url: url.trim(),
      baseUrl: baseUrl.trim(),
      // The stored token is never sent back, so a blank field keeps it.
      ...(token.trim() ? { token: token.trim() } : forget ? { token: null } : {}),
    });
  };

  return (
    <form className="form notify-form" onSubmit={submit}>
      <label htmlFor={`${id}-kind`}>Service</label>
      <select
        id={`${id}-kind`}
        className="input"
        value={provider}
        onChange={(e) => setProvider(e.target.value as NotificationProvider)}
      >
        <option value="ntfy">ntfy</option>
        <option value="webhook">Webhook (Discord, Slack or your own)</option>
      </select>
      <label htmlFor={`${id}-url`}>{provider === 'ntfy' ? 'Topic address' : 'Webhook address'}</label>
      <input
        id={`${id}-url`}
        type="url"
        className="input"
        required
        placeholder={
          provider === 'ntfy'
            ? 'https://ntfy.sh/a-long-name-nobody-guesses'
            : 'https://discord.com/api/webhooks/…'
        }
        value={url}
        onChange={(e) => setUrl(e.target.value)}
      />
      <label htmlFor={`${id}-token`}>Token, if it asks for one</label>
      <input
        id={`${id}-token`}
        type="password"
        autoComplete="new-password"
        className="input"
        placeholder={settings.tokenConfigured ? 'Saved. Leave empty to keep it.' : undefined}
        value={token}
        onChange={(e) => setToken(e.target.value)}
      />
      {settings.tokenConfigured && (
        <label className="review-checkbox-label">
          <input type="checkbox" checked={forget} onChange={(e) => setForget(e.target.checked)} />
          Delete the saved token
        </label>
      )}
      <label htmlFor={`${id}-base`}>Address of this Emberline</label>
      <input
        id={`${id}-base`}
        type="url"
        className="input"
        aria-describedby={`${id}-base-help`}
        value={baseUrl}
        onChange={(e) => setBaseUrl(e.target.value)}
      />
      <p id={`${id}-base-help`} className="muted small">
        Messages link to the run here, so use an address your phone can open.
      </p>
      <div className="form-actions">
        <button type="submit" className="btn btn-sm btn-primary" disabled={busy || !url.trim()}>
          Save
        </button>
        <button type="button" className="btn btn-sm" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
