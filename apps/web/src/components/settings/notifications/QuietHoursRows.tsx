import type {
  NotificationSettingsView,
  QuietHours,
  UpdateNotificationSettingsBody,
} from '@emberline/protocol';
import { SettingRow } from '../../ui/SettingRow';
import { SwitchRow, useCommitted } from '../fields';
import { t } from '../../../i18n';

const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

/** A daily time in which nothing is sent, in the time zone of the browser that turned it on. */
export function QuietHoursRows({
  settings,
  save,
}: {
  settings: NotificationSettingsView;
  save: (patch: UpdateNotificationSettingsBody) => Promise<boolean>;
}) {
  const quiet = settings.quietHours;
  const change = (patch: Partial<QuietHours>) => save({ quietHours: { ...quiet, ...patch } });
  const here = browserZone();

  return (
    <>
      <SwitchRow
        label={t('Quiet hours')}
        summary={t('Holds messages back, then sends one.')}
        checked={quiet.enabled}
        onChange={(enabled) => void change(enabled ? { enabled, timeZone: here } : { enabled })}
      />
      {quiet.enabled && (
        <SettingRow
          label={t('Every day')}
          summary={t('Time zone: {timeZone}', { timeZone: quiet.timeZone })}
          control={
            <div className="quiet-hours">
              <TimeField label={t('From')} value={quiet.from} onSave={(from) => change({ from })} />
              <TimeField label={t('Until')} value={quiet.to} onSave={(to) => change({ to })} />
              {quiet.timeZone !== here && (
                <button type="button" className="btn btn-sm" onClick={() => void change({ timeZone: here })}>
                  {t('Use {timeZone}', { timeZone: here })}
                </button>
              )}
            </div>
          }
        />
      )}
    </>
  );
}

function TimeField({
  label,
  value,
  onSave,
}: {
  label: string;
  value: string;
  onSave: (next: string) => Promise<boolean>;
}) {
  // An emptied field puts the saved time back.
  const field = useCommitted(value, async (next) => (next === '' ? false : onSave(next)));
  return (
    <label className="quiet-hours-field">
      <span className="muted">{label}</span>
      <input type="time" className="input" {...field} />
    </label>
  );
}
