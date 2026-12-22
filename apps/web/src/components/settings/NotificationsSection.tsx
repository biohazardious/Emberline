import type { NotificationSettingsView, UpdateNotificationSettingsBody } from '@emberline/protocol';
import { useState } from 'react';
import { api, errorMessage } from '../../api';
import { useApi } from '../../hooks/useApi';
import { ViewErrorBanner, ViewLoadingState } from '../ErrorBoundary';
import { Disclosure } from '../ui/Disclosure';
import { SettingsGroup, SwitchRow } from './fields';
import { MessageAddress } from './notifications/MessageAddress';
import { PushDevicesGroup } from './notifications/PushDevicesGroup';

/** Where Emberline reaches you while it is closed, and about what. */
export function NotificationsSection() {
  const query = useApi<NotificationSettingsView>('/api/notifications', false);
  const [error, setError] = useState<string | null>(null);
  const settings = query.data;

  const save = async (patch: UpdateNotificationSettingsBody): Promise<boolean> => {
    setError(null);
    try {
      query.setData(await api<NotificationSettingsView>('/api/notifications', 'PATCH', patch));
      return true;
    } catch (e) {
      setError(errorMessage(e));
      return false;
    }
  };

  if (!settings) {
    return query.error ? (
      <ViewErrorBanner
        label="Could not load the notification settings"
        error={query.error}
        onRetry={query.refresh}
      />
    ) : (
      <ViewLoadingState label="Loading notifications…" />
    );
  }

  const event = (
    key: 'onWaitingInput' | 'onRunFinished' | 'onRateLimited' | 'onQuotaResumed' | 'onGitEvents',
  ) => ({
    checked: settings[key],
    onChange: (on: boolean) => void save({ [key]: on }),
  });

  return (
    <>
      <PushDevicesGroup />
      <MessageAddress settings={settings} save={save} />
      <SettingsGroup title="Tell me when" help="Nothing is sent about a run you are looking at.">
        <SwitchRow
          label="An agent needs you"
          summary="It asks a question, wants a permission, failed or stopped moving."
          {...event('onWaitingInput')}
        />
        <SwitchRow
          label="Work is ready to review"
          summary="An agent finished and its changes wait for you."
          {...event('onRunFinished')}
        />
        <Disclosure label="More events">
          <SwitchRow
            label="An agent reaches its usage limit"
            summary="Its tasks wait or move to another agent."
            {...event('onRateLimited')}
          />
          <SwitchRow
            label="A usage limit is over"
            summary="Waiting tasks start again."
            {...event('onQuotaResumed')}
          />
          <SwitchRow
            label="A pull stops or a release finishes"
            summary="From the Git page of a project."
            {...event('onGitEvents')}
          />
        </Disclosure>
      </SettingsGroup>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}
