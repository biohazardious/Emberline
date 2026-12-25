/**
 * What was typed and not saved yet, kept while another page is open and shown again when its own page
 * is opened. Only in memory: it may hold what must not be stored, and the browser asks before the whole
 * window goes.
 */
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

const kept = new Map<string, unknown>();
const listeners = new Set<() => void>();
const listen = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

const useStore = <T>(read: () => T): T => useSyncExternalStore(listen, read, read);

const warn = (event: BeforeUnloadEvent) => {
  event.preventDefault();
  event.returnValue = '';
};

export const readKept = <T>(key: string): T | null => (kept.get(key) as T | undefined) ?? null;

/** Null when there is nothing left to save. */
export function keep(key: string, draft: unknown): void {
  if (draft === null) kept.delete(key);
  else kept.set(key, draft);
  if (kept.size > 0) window.addEventListener('beforeunload', warn);
  else window.removeEventListener('beforeunload', warn);
  for (const listener of listeners) listener();
}

/** For what was deleted: nothing typed for it can be saved any more. */
export function forgetUnder(prefix: string): void {
  for (const key of [...kept.keys()].filter((key) => key.startsWith(prefix))) keep(key, null);
}

const keysUnder = (prefix: string) => [...kept.keys()].filter((key) => key.startsWith(prefix)).join('\n');

/** Whether something typed under this key is not saved. */
export const isKept = (key: string): boolean => kept.has(key);

/** What comes after `prefix` in the first key that holds something unsaved. */
export const firstKept = (prefix: string): string | null =>
  [...kept.keys()].find((key) => key.startsWith(prefix))?.slice(prefix.length) ?? null;

/** The names under `prefix` that hold something unsaved, such as the sections of a settings page. */
export function useUnsaved(prefix: string): string[] {
  const keys = useStore(() => keysUnder(prefix));
  return keys ? [...new Set(keys.split('\n').map((key) => key.slice(prefix.length).split('/')[0]!))] : [];
}

export interface KeptForm<T extends object> {
  /** What the fields show: what was typed, else what is saved. */
  values: T;
  /** Only what differs from what is saved. */
  changed: Partial<T>;
  dirty: boolean;
  set: (patch: Partial<T>) => void;
  /** Back to what is saved; with `sent`, only where nothing else was typed since. */
  forget: (sent?: Partial<T>) => void;
}

const differing = <T extends object>(typed: Partial<T>, saved: T): Partial<T> =>
  Object.fromEntries(
    Object.entries(typed).filter(([name, value]) => !Object.is(value, saved[name as keyof T])),
  ) as Partial<T>;

/**
 * The fields of a form over what is `saved`. Passwords and tokens do not belong in it: they stay in the
 * component and go with it.
 */
export function useKeptForm<T extends object>(key: string, saved: T): KeptForm<T> {
  const typed = useStore(() => readKept<Partial<T>>(key));
  const changed = typed ? differing(typed, saved) : {};
  const write = (next: Partial<T>) => {
    const left = differing(next, saved);
    keep(key, Object.keys(left).length > 0 ? left : null);
  };
  const forget = useCallback(
    (sent?: Partial<T>) => {
      const now = readKept<Partial<T>>(key);
      if (!now) return;
      const left = sent ? differing(now, sent as T) : {};
      keep(key, Object.keys(left).length > 0 ? left : null);
    },
    [key],
  );
  const dirty = Object.keys(changed).length > 0;
  // What was typed has become what is saved.
  useEffect(() => {
    if (typed && !dirty) keep(key, null);
  }, [key, typed, dirty]);
  return {
    values: { ...saved, ...changed },
    changed,
    dirty,
    set: (patch) => write({ ...readKept<Partial<T>>(key), ...patch }),
    forget,
  };
}

/** The text of one field; null while it is as `stored`. The key must not change while it is shown. */
export function useKeptText(key: string): [string | null, (text: string | null, stored?: string) => void] {
  const [draft, setDraft] = useState(() => readKept<string>(key));
  return [
    draft,
    (text, stored) => {
      keep(key, text === stored ? null : text);
      setDraft(text);
    },
  ];
}
