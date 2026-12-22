import { useEffect, useState } from 'react';
import { t } from './i18n';

/** Compact relative time, e.g. "12s ago", "3h ago". */
export function timeAgo(iso: string, now = Date.now()): string {
  const seconds = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (seconds < 60) return t('{seconds}s ago', { seconds });
  if (seconds < 3600) return t('{seconds}m ago', { seconds: Math.round(seconds / 60) });
  if (seconds < 86_400) return t('{seconds}h ago', { seconds: Math.round(seconds / 3600) });
  return t('{seconds}d ago', { seconds: Math.round(seconds / 86_400) });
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
    : t('has reset since');

export function formatCountdown(target: string, now: number): string {
  const seconds = Math.max(0, Math.round((Date.parse(target) - now) / 1000));
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s.toString().padStart(2, '0')}s`;
  return `${s}s`;
}
