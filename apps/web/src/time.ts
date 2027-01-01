import { useEffect, useState } from 'react';
import { dateLocale, t } from './i18n';

/** The largest unit that fits the time since `iso`: seconds, minutes, hours or days. */
function since(iso: string, now: number): { unit: 's' | 'm' | 'h' | 'd'; n: number } {
  const seconds = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (seconds < 60) return { unit: 's', n: seconds };
  if (seconds < 3600) return { unit: 'm', n: Math.round(seconds / 60) };
  if (seconds < 86_400) return { unit: 'h', n: Math.round(seconds / 3600) };
  return { unit: 'd', n: Math.round(seconds / 86_400) };
}

/** Compact relative time, e.g. "12s ago", "3h ago". */
export function timeAgo(iso: string, now = Date.now()): string {
  const { unit, n } = since(iso, now);
  if (unit === 's') return t('{n}s ago', { n });
  if (unit === 'm') return t('{n}m ago', { n });
  if (unit === 'h') return t('{n}h ago', { n });
  return t('{n}d ago', { n });
}

/** How long it has been, e.g. "12s", "3h". */
export function timeSince(iso: string, now = Date.now()): string {
  const { unit, n } = since(iso, now);
  if (unit === 's') return t('{n}s', { n });
  if (unit === 'm') return t('{n}m', { n });
  if (unit === 'h') return t('{n}h', { n });
  return t('{n}d', { n });
}

/** The day of `iso` in this time zone: "Today", "Yesterday", or its date. */
export function dayName(iso: string, now = Date.now()): string {
  const day = new Date(iso);
  const today = new Date(now);
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  if (day.toDateString() === today.toDateString()) return t('Today');
  if (day.toDateString() === yesterday.toDateString()) return t('Yesterday');
  return day.toLocaleDateString(dateLocale, {
    day: 'numeric',
    month: 'long',
    ...(day.getFullYear() !== today.getFullYear() && { year: 'numeric' }),
  });
}

/** Re-renders every `ms` so countdowns stay fresh. */
export function useNow(ms: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(timer);
  }, [ms]);
  return now;
}

/** When a usage window starts again. The numbers beside it can be older than that moment. */
export const resetText = (target: string, now: number): string =>
  Date.parse(target) > now
    ? t('resets in {countdown}', { countdown: formatCountdown(target, now) })
    : t('has reset');

/** The same where there is little room: only the largest unit, but hours and minutes under ten hours. */
export function shortResetText(target: string, now: number): string {
  const minutes = Math.floor((Date.parse(target) - now) / 60_000);
  const days = Math.floor(minutes / 1_440);
  if (days >= 2) return t('resets in {days}d', { days });
  if (minutes >= 600) return t('resets in {hours}h', { hours: Math.floor(minutes / 60) });
  return minutes >= 1 && minutes < 60 ? t('resets in {minutes}m', { minutes }) : resetText(target, now);
}

export function formatCountdown(target: string, now: number): string {
  const seconds = Math.max(0, Math.round((Date.parse(target) - now) / 1000));
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (d > 0) return t('{d}d {h}h', { d, h });
  if (h > 0) return t('{h}h {m}m', { h, m });
  if (m > 0) return t('{m}m {s}s', { m, s: s.toString().padStart(2, '0') });
  return t('{n}s', { n: s });
}

/** A date of core's calendar, read as noon so that no time zone moves it. */
export const dayText = (date: string, options: Intl.DateTimeFormatOptions) =>
  new Date(`${date}T12:00:00`).toLocaleDateString(dateLocale, options);
