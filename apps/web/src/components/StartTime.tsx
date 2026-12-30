import { useId } from 'react';
import { t } from '../i18n';

const DAY_MS = 86_400_000;
const two = (n: number) => String(n).padStart(2, '0');

/** What a date and time field holds: the wall clock where the person is. */
export const fieldTime = (at: Date): string =>
  `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}T${two(at.getHours())}:${two(at.getMinutes())}`;

/** Tonight at 23:00, or tomorrow's when that is over. */
export function nextNight(now = Date.now()): string {
  const at = new Date(now);
  at.setHours(23, 0, 0, 0);
  return fieldTime(at.getTime() > now ? at : new Date(at.getTime() + DAY_MS));
}

/** The moment the field names; null when it names none that is still to come. */
export function startMoment(value: string, now = Date.now()): string | null {
  const at = new Date(value).getTime();
  return at > now ? new Date(at).toISOString() : null;
}

/** When a task starts by itself. */
export function StartTimeField({
  id,
  value,
  onChange,
  disabled = false,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const noteId = useId();
  return (
    <div className="start-time">
      <label htmlFor={id}>{t('Start at')}</label>
      <input
        id={id}
        type="datetime-local"
        className="input"
        value={value}
        min={fieldTime(new Date())}
        disabled={disabled}
        aria-describedby={noteId}
        onChange={(e) => onChange(e.target.value)}
      />
      <span id={noteId} className="muted small" role="status">
        {startMoment(value) ? t('Your local time.') : t('Pick a time that is still to come.')}
      </span>
    </div>
  );
}
