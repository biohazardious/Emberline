import type { Run } from '@emberline/protocol';
import { useEffect, useMemo } from 'react';
import { needsYouRuns } from '../homeGroups';

const BASE_TITLE = 'Emberline';

/**
 * The runs that need you in every project, oldest first. Keeps the tab title and favicon badge in
 * sync. Notifications come from the server (Web Push, ntfy, webhook), which knows what was seen.
 */
export function useAttention(runs: Run[] | undefined): { items: Run[]; count: number } {
  const items = useMemo(() => needsYouRuns(runs ?? []), [runs]);
  const count = items.length;
  useEffect(() => {
    document.title = count > 0 ? `(${count}) ${BASE_TITLE}` : BASE_TITLE;
    setFaviconBadge(count > 0);
  }, [count]);

  return { items, count };
}

let originalIcon: string | null = null;
let badgedIcon: string | null = null;

/** Adds (or removes) a dot on the SVG favicon. */
function setFaviconBadge(on: boolean): void {
  const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (!link) return;
  originalIcon ??= link.href;
  if (!on) {
    link.href = originalIcon;
    return;
  }
  if (badgedIcon) {
    link.href = badgedIcon;
    return;
  }
  void fetch(originalIcon)
    .then((res) => res.text())
    .then((svg) => {
      const dot = '<circle cx="80%" cy="20%" r="20%" fill="#ef4444" stroke="#fff" stroke-width="3%"/>';
      badgedIcon = `data:image/svg+xml,${encodeURIComponent(svg.replace(/<\/svg>\s*$/, `${dot}</svg>`))}`;
      link.href = badgedIcon;
    })
    .catch(() => undefined);
}
