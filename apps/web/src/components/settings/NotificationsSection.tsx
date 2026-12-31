import type { NotificationSettingsView, UpdateNotificationSettingsBody } from '@emberline/protocol';
import { useState } from 'react';
import { api, errorMessage } from '../../api';
import { useApi } from '../../hooks/useApi';
import { saySaved } from '../../savedNotice';
import { ViewErrorBanner, ViewLoadingState } from '../ErrorBoundary';
import { Disclosure } from '../ui/Disclosure';
import { SettingsGroup, SwitchRow, TypedForm, useTypedFields } from './fields';
import { MessageAddress } from './notifications/MessageAddress';
import { PushDevicesGroup } from './notifications/PushDevicesGroup';
import { QuietHoursRows } from './notifications/QuietHoursRows';
import { t } from '../../i18n';

/** Where Emberline reaches you while it is closed, and about what. */
export function NotificationsSection() {
  const query = useApi<NotificationSettingsView>('/api/notifications', false);
  const [error, setError] = useState<string | null>(null);
  const settings = query.data;

  const save = async (patch: UpdateNotificationSettingsBody): Promise<boolean> => {
    setError(null);
    try {
      query.setData(await api<NotificationSettingsView>('/api/notifications', 'PATCH', patch));
      saySaved();
      return true;
    } catch (e) {
      setError(errorMessage(e));
      return false;
    }
  };

  if (!settings) {
    return query.error ? (
      <ViewErrorBanner
        label={t('Could not load the notification settings')}
        error={query.error}
        onRetry={query.refresh}
      />
    ) : (
      <ViewLoadingState label={t('Loading notifications…')} />
    );
  }

  return <Notifications settings={settings} save={save} error={error} />;
}

function Notifications({
  settings,
  save,
  error,
}: {
  settings: NotificationSettingsView;
  save: (patch: UpdateNotificationSettingsBody) => Promise<boolean>;
  error: string | null;
}) {
  const { quietHours } = settings;
  const times = useTypedFields(
    'settings/notifications/quiet-hours',
    { from: quietHours.from, to: quietHours.to },
    (changed) => save({ quietHours: { ...quietHours, ...changed } }),
  );
  const event = (
    key:
      | 'onWaitingInput'
      | 'onRunFinished'
      | 'onRateLimited'
      | 'onQuotaResumed'
      | 'onGitEvents'
      | 'onNewVersion',
  ) => ({
    checked: settings[key],
    onChange: (on: boolean) => void save({ [key]: on }),
  });

  return (
    <>
      <PushDevicesGroup />
      <MessageAddress settings={settings} save={save} />
      <TypedForm fields={times} error={error}>
        <SettingsGroup title={t('Tell me when')} help={t('Nothing is sent about a run you are looking at.')}>
          <SwitchRow
            label={t('An agent needs you')}
            summary={t('It asks or stopped, or a schedule or backup failed.')}
            {...event('onWaitingInput')}
          />
          <SwitchRow
            label={t('Work is ready to review')}
            summary={t('An agent finished and its changes wait for you.')}
            {...event('onRunFinished')}
          />
          <Disclosure label={t('More events')}>
            <SwitchRow
              label={t('An agent reaches its usage limit')}
              summary={t('Its tasks wait or move to another agent.')}
              {...event('onRateLimited')}
            />
            <SwitchRow
              label={t('A usage limit is over')}
              summary={t('Waiting tasks start again.')}
              {...event('onQuotaResumed')}
            />
            <SwitchRow
              label={t('A pull stops, or a release or deploy ends')}
              summary={t('From the Git page of a project.')}
              {...event('onGitEvents')}
            />
            <SwitchRow
              label={t('A new version of Emberline is out')}
              summary={t('Once for each version, while Emberline looks for updates.')}
              {...event('onNewVersion')}
            />
          </Disclosure>
          <QuietHoursRows settings={settings} times={times} save={save} />
        </SettingsGroup>
      </TypedForm>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}
