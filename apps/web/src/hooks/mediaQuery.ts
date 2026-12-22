import { useSyncExternalStore } from 'react';

/** Where the layout has room for one column only. The CSS files use the same width. */
export const NARROW = '(max-width: 820px)';

/** Whether a media query matches now; for what CSS alone cannot change. */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const list = window.matchMedia(query);
      list.addEventListener('change', onChange);
      return () => list.removeEventListener('change', onChange);
    },
    () => window.matchMedia(query).matches,
  );
}
