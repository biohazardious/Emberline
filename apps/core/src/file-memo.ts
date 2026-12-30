import { readFileSync, statSync } from 'node:fs';

interface Remembered {
  state: string;
  value: unknown;
}

/**
 * What `read` makes of a small file's text, remembered until the file changes; `missing` while there is
 * none or it cannot be read. One function per memo: what it returns must depend on the text alone.
 */
export function fileMemo<T>(read: (text: string, file: string) => T, missing: T): (file: string) => T {
  const known = new Map<string, Remembered>();
  return (file) => {
    try {
      const { mtimeMs, ctimeMs, size, ino } = statSync(file);
      const state = `${mtimeMs}:${ctimeMs}:${size}:${ino}`;
      const before = known.get(file);
      if (before?.state === state) return before.value as T;
      const value = read(readFileSync(file, 'utf8'), file);
      // A file written just now can change again within the same tick of its clock.
      if (Date.now() - ctimeMs > 1_000) known.set(file, { state, value });
      return value;
    } catch {
      known.delete(file);
      return missing;
    }
  };
}
