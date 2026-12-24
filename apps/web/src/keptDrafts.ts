/**
 * What was typed and not saved yet, kept while another page is open and shown again when its own page
 * is opened. Only in memory: it may hold what must not be stored, and the browser asks before the whole
 * window goes.
 */
import { useState } from 'react';

const kept = new Map<string, unknown>();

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
