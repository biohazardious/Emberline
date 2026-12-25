import { useEffect, useSyncExternalStore } from 'react';
import { t } from './i18n';

/** One short line at the bottom of a settings page: what was just saved or done. */
let said: string | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();
const listen = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

const read = () => said;

export function sayNotice(next: string | null, forMs?: number): void {
  clearTimeout(timer);
  timer = next !== null && forMs ? setTimeout(() => sayNotice(null), forMs) : undefined;
  said = next;
  for (const listener of listeners) listener();
}

export const saySaved = () => sayNotice(t('Saved.'), 4_000);

export function SavedNotice() {
  const text = useSyncExternalStore(listen, read, read);
  useEffect(() => () => sayNotice(null), []);
  return (
    <p className="settings-saved" role="status">
      {text}
    </p>
  );
}
