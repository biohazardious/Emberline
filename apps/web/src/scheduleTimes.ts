import { dateLocale, t } from './i18n';

/** A schedule as a person chooses it; what these cannot say is written as a cron expression. */
export interface ScheduleTime {
  every: 'day' | 'weekdays' | 'week' | 'month';
  /** `HH:MM`. */
  time: string;
  /** 0 is Sunday, as cron counts. */
  weekday: number;
  /** 1 to 28: every month has them. */
  monthday: number;
}
export type ScheduleEvery = ScheduleTime['every'] | 'custom';

export const LAST_MONTHDAY = 28;

/** Sunday first, as the server counts them. */
export const weekdays = () =>
  Array.from({ length: 7 }, (_, day) =>
    new Date(Date.UTC(2026, 0, 4 + day)).toLocaleDateString(dateLocale, { weekday: 'long', timeZone: 'UTC' }),
  );

const two = (n: number) => String(n).padStart(2, '0');

const NICKNAMES: Record<string, string> = {
  '@daily': '0 0 * * *',
  '@midnight': '0 0 * * *',
  '@weekly': '0 0 * * 0',
  '@monthly': '0 0 1 * *',
};

/** The choices a cron expression stands for; null when they cannot say it. */
export function readCron(expr: string): ScheduleTime | null {
  const text = expr.trim();
  const found = /^(\d{1,2}) (\d{1,2}) (\*|\d{1,2}) \* (\*|1-5|[0-7])$/.exec(
    (NICKNAMES[text.toLowerCase()] ?? text).replace(/\s+/g, ' '),
  );
  if (!found) return null;
  const [, minute, hour, monthday, weekday] = found as unknown as [string, string, string, string, string];
  if (Number(minute) > 59 || Number(hour) > 23) return null;
  const at = { time: `${two(Number(hour))}:${two(Number(minute))}`, weekday: 1, monthday: 1 };
  if (monthday !== '*') {
    const day = Number(monthday);
    return weekday === '*' && day >= 1 && day <= LAST_MONTHDAY
      ? { ...at, every: 'month', monthday: day }
      : null;
  }
  if (weekday === '*') return { ...at, every: 'day' };
  if (weekday === '1-5') return { ...at, every: 'weekdays' };
  return { ...at, every: 'week', weekday: Number(weekday) % 7 };
}

export function writeCron({ every, time, weekday, monthday }: ScheduleTime): string {
  const [hour, minute] = time.split(':').map(Number);
  const at = `${minute} ${hour}`;
  switch (every) {
    case 'day':
      return `${at} * * *`;
    case 'weekdays':
      return `${at} * * 1-5`;
    case 'week':
      return `${at} * * ${weekday}`;
    case 'month':
      return `${at} ${monthday} * *`;
  }
}

/** A cron expression in words, e.g. "Every day, 02:00"; as it is when it says more than that. */
export function sayCron(expr: string): string {
  const when = readCron(expr);
  if (!when) return expr;
  const { time } = when;
  switch (when.every) {
    case 'day':
      return t('Every day, {time}', { time });
    case 'weekdays':
      return t('Weekdays, {time}', { time });
    case 'week':
      return t('Every {weekday}, {time}', { weekday: weekdays()[when.weekday]!, time });
    case 'month':
      return t('Every month on day {day}, {time}', { day: when.monthday, time });
  }
}
