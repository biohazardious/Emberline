import { useState } from 'react';
import { t } from '../i18n';
import { LAST_MONTHDAY, readCron, type ScheduleEvery, weekdays, writeCron } from '../scheduleTimes';
import { Select } from './ui/Select';

const START = { every: 'day', time: '02:00', weekday: 1, monthday: 1 } as const;

/** When a job runs: chosen from everyday words, or written as a cron expression under "Custom". */
export function ScheduleTimeFields({ value, onChange }: { value: string; onChange: (cron: string) => void }) {
  const read = readCron(value);
  /** The person wants to write it, although the choices could say it too. */
  const [writing, setWriting] = useState(false);
  const when = writing ? null : read;

  return (
    <>
      <label>
        {t('Repeats')}
        <Select
          className="input"
          value={when?.every ?? 'custom'}
          onChange={(chosen) => {
            const every = chosen as ScheduleEvery;
            setWriting(every === 'custom');
            if (every !== 'custom') onChange(writeCron({ ...(read ?? START), every }));
          }}
        >
          <option value="day">{t('Every day')}</option>
          <option value="weekdays">{t('On weekdays')}</option>
          <option value="week">{t('Every week')}</option>
          <option value="month">{t('Every month')}</option>
          <option value="custom">{t('Custom (cron)')}</option>
        </Select>
      </label>
      {when?.every === 'week' && (
        <label>
          {t('Day')}
          <Select
            className="input"
            value={when.weekday}
            onChange={(chosen) => onChange(writeCron({ ...when, weekday: Number(chosen) }))}
          >
            {weekdays().map((name, day) => (
              <option key={name} value={day}>
                {name}
              </option>
            ))}
          </Select>
        </label>
      )}
      {when?.every === 'month' && (
        <label>
          {t('Day of the month')}
          <Select
            className="input"
            value={when.monthday}
            onChange={(chosen) => onChange(writeCron({ ...when, monthday: Number(chosen) }))}
          >
            {Array.from({ length: LAST_MONTHDAY }, (_, i) => (
              <option key={i + 1} value={i + 1}>
                {i + 1}
              </option>
            ))}
          </Select>
        </label>
      )}
      {when ? (
        <label>
          {t('Time')}
          <input
            type="time"
            className="input"
            value={when.time}
            // An emptied field has no time to write down; the last one stays.
            onChange={(e) => e.target.value && onChange(writeCron({ ...when, time: e.target.value }))}
            required
          />
        </label>
      ) : (
        <label>
          {t('Cron expression')}
          <input
            type="text"
            className="input mono"
            placeholder={t('Cron (e.g. 0 2 * * * or @daily)')}
            value={value}
            onChange={(e) => {
              setWriting(true);
              onChange(e.target.value);
            }}
            required
          />
        </label>
      )}
    </>
  );
}
