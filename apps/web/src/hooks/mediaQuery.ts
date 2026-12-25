import { useSyncExternalStore } from 'react';

/** Where the layout has room for one column only. The CSS files use the same width. */
export const NARROW = '(max-width: 820px)';

/** Where the sections of a settings page and an open one do not fit beside each other; settings-page.css uses the same width. */
export const SETTINGS_NARROW = '(max-width: 860px)';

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
