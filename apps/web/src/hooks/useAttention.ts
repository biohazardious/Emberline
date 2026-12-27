import type { Run } from '@emberline/protocol';
import { useEffect, useMemo } from 'react';
import { needsYouRuns } from '../homeGroups';

/** The browser tab's title; a named install starts with its name, as tabs cut off the end. */
export const pageTitle = (instanceName?: string) =>
  instanceName ? `${instanceName} · Emberline` : 'Emberline';

/**
 * The runs that need you in every project, oldest first. Keeps the tab title and favicon badge in
 * sync. Notifications come from the server (Web Push, ntfy, webhook), which knows what was seen.
 */
export function useAttention(
  runs: Run[] | undefined,
  instanceName?: string,
): { items: Run[]; count: number } {
  const items = useMemo(() => needsYouRuns(runs ?? []), [runs]);
  const count = items.length;
  useEffect(() => {
    const title = pageTitle(instanceName);
    document.title = count > 0 ? `(${count}) ${title}` : title;
    setFaviconBadge(count > 0);
  }, [count, instanceName]);

  return { items, count };
}

let originalIcon: string | null = null;
let badgedIcon: string | null = null;
let badged = false;

/** Adds (or removes) a dot on the SVG favicon. */
function setFaviconBadge(on: boolean): void {
  const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (!link) return;
  originalIcon ??= link.href;
  badged = on;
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
      // Nothing may wait any more by now.
      if (badged) link.href = badgedIcon;
    })
    .catch(() => undefined);
}
