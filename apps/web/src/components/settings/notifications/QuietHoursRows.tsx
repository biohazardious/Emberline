import type {
  NotificationSettingsView,
  QuietHours,
  UpdateNotificationSettingsBody,
} from '@emberline/protocol';
import { SettingRow } from '../../ui/SettingRow';
import { SwitchRow, type TypedFields } from '../fields';
import { t } from '../../../i18n';

/** What is typed for the hours; the page around it saves them. */
export type QuietTimes = TypedFields<Pick<QuietHours, 'from' | 'to'>>;

const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

/** A daily time in which nothing is sent, in the time zone of the browser that turned it on. */
export function QuietHoursRows({
  settings,
  times,
  save,
}: {
  settings: NotificationSettingsView;
  times: QuietTimes;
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
              <TimeField label={t('From')} field={times.field('from')} />
              <TimeField label={t('Until')} field={times.field('to')} />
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

function TimeField({ label, field }: { label: string; field: ReturnType<QuietTimes['field']> }) {
  return (
    <label className="quiet-hours-field">
      <span className="muted">{label}</span>
      <input type="time" className="input" required {...field} />
    </label>
  );
}
