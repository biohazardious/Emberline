import type { PushDevicesResponse, TestNotificationResponse } from '@emberline/protocol';
import { useEffect, useState } from 'react';
import { api } from '../../../api';
import { useApi } from '../../../hooks/useApi';
import {
  deviceName,
  pushSupport,
  type PushSupport,
  thisDeviceId,
  turnOffPush,
  turnOnPush,
} from '../../../push';
import { SettingRow } from '../../ui/SettingRow';
import { Switch } from '../../ui/Switch';
import { SettingsGroup } from '../fields';
import { useAct } from './useAct';
import { dateLocale, t } from '../../../i18n';

const WHY_NOT: Record<Exclude<PushSupport, 'ready'>, string> = {
  insecure: t('Browsers allow this only over HTTPS, and this page is on plain HTTP. Use ntfy below instead.'),
  needs_install: t('Add Emberline to the Home Screen with the Share menu, then turn this on in the app.'),
  unsupported: t('This browser has no notifications for closed pages. Use ntfy below instead.'),
};

/** Notifications from the browser itself: this one, and the others that asked. */
export function PushDevicesGroup() {
  const support = pushSupport();
  const query = useApi<PushDevicesResponse>('/api/notifications/devices', false);
  const [own, setOwn] = useState<string | null>(null);
  const { act, busy, message } = useAct();

  useEffect(() => {
    void thisDeviceId().then(setOwn, () => setOwn(null));
  }, []);

  const devices = query.data?.devices ?? [];
  // Removed on another device: the browser still has its subscription, but nothing is sent to it.
  const on = own !== null && devices.some((d) => d.id === own);
  const others = devices.filter((d) => d.id !== own);

  const toggle = (next: boolean) =>
    act(async () => {
      const answer = next ? await turnOnPush(query.data!.publicKey) : await turnOffPush();
      if (answer) query.setData(answer);
      setOwn(await thisDeviceId());
      return null;
    });

  const test = (id: string) =>
    act(async () => {
      const sent = await api<TestNotificationResponse>(`/api/notifications/devices/${id}/test`, 'POST', {});
      if (!sent.ok)
        throw new Error(t("The browser's push service did not take it: {error}", { error: sent.error }));
      return t('Sent. It shows up in a moment.');
    });

  return (
    <SettingsGroup title={t('On this device')}>
      <SettingRow
        label={t('Notify this browser')}
        summary={
          support === 'ready'
            ? t('Reaches {deviceName} while Emberline is closed, and a click opens the run.', {
                deviceName: deviceName(),
              })
            : WHY_NOT[support]
        }
        control={
          support === 'ready' && (
            <>
              {on && (
                <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void test(own)}>
                  {t('Send a test')}
                </button>
              )}
              <Switch
                checked={on}
                disabled={busy || !query.data}
                onChange={(next) => void toggle(next)}
                ariaLabel={t('Notify this browser')}
              />
            </>
          )
        }
      />
      {others.map((d) => (
        <SettingRow
          key={d.id}
          label={d.name}
          summary={t('Added {toLocaleDateString}', {
            toLocaleDateString: new Date(d.createdAt).toLocaleDateString(dateLocale),
          })}
          control={
            <button
              type="button"
              className="btn btn-sm btn-ghost danger"
              aria-label={t('Remove {name}', { name: d.name })}
              disabled={busy}
              onClick={() =>
                void act(async () => {
                  query.setData(
                    await api<PushDevicesResponse>(`/api/notifications/devices/${d.id}`, 'DELETE'),
                  );
                  return t('{name} gets no more notifications.', { name: d.name });
                })
              }
            >
              {t('Remove')}
            </button>
          }
        />
      ))}
      {message}
    </SettingsGroup>
  );
}
