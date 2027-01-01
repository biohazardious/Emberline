import { type Dispatch, type SetStateAction, useCallback, useRef, useState } from 'react';

/** What was typed into something that closes, by what it belongs to and by field. Gone with the page. */
const kept = new Map<string | number, Map<string, unknown>>();

export const forgetKept = (owner: string | number): void => void kept.delete(owner);
export const forgetAllKept = (): void => kept.clear();

/** Like `useState`, and still there when the component is shown again. */
export function useKept<T>(
  owner: string | number,
  field: string,
  initial: T,
): [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() => {
    const fields = kept.get(owner);
    return fields?.has(field) ? (fields.get(field) as T) : initial;
  });
  const latest = useRef(value);
  const set = useCallback(
    (next: SetStateAction<T>) => {
      latest.current = typeof next === 'function' ? (next as (now: T) => T)(latest.current) : next;
      const fields = kept.get(owner) ?? new Map<string, unknown>();
      kept.set(owner, fields.set(field, latest.current));
      setValue(latest.current);
    },
    [owner, field],
  );
  return [value, set];
}
