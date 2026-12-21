import { RUN_STATUS_LABELS, type Run } from '@emberline/protocol';
import { useEffect, useMemo, useRef } from 'react';
import { needsYouRuns } from '../homeGroups';
import { statusSummary } from '../runStatus';

const BASE_TITLE = 'Emberline';

/** True when the browser can show desktop notifications (secure contexts only: HTTPS or localhost). */
export const notificationsSupported = () => typeof Notification !== 'undefined' && window.isSecureContext;

/** Identifies one ask: a new question from the same run is news again. Null when there is nothing to tell. */
export function newsKey(run: Run): string | null {
  const { kind, seen } = run.status;
  if (seen || (kind !== 'needs_you' && kind !== 'ready')) return null;
  return `${run.id}:${kind}:${run.attention?.occurrence ?? ''}`;
}

/**
 * The runs that need you in every project, oldest first. Keeps the tab title and favicon badge in
 * sync, and raises a desktop notification when a run newly needs you or is ready to review while the
 * tab is in the background. What was seen is the server's to know, so it holds on every device.
 */
export function useAttention(
  runs: Run[] | undefined,
  onOpen: (run: Run) => void,
): { items: Run[]; count: number } {
  const items = useMemo(() => needsYouRuns(runs ?? []), [runs]);
  const count = items.length;
  useEffect(() => {
    document.title = count > 0 ? `(${count}) ${BASE_TITLE}` : BASE_TITLE;
    setFaviconBadge(count > 0);
  }, [count]);

  const known = useRef<Set<string> | null>(null);
  const openRef = useRef(onOpen);
  openRef.current = onOpen;
  useEffect(() => {
    if (!runs) return;
    const previous = known.current;
    known.current = new Set(runs.map(newsKey).filter((key) => key !== null));
    if (!previous || !notificationsSupported() || Notification.permission !== 'granted') return;
    if (document.visibilityState === 'visible') return;
    for (const run of runs) {
      const key = newsKey(run);
      if (key === null || previous.has(key)) continue;
      const note = new Notification(`${RUN_STATUS_LABELS[run.status.kind]}: ${run.title ?? 'Agent run'}`, {
        body: statusSummary(run.status, Date.now()),
        tag: run.id,
        icon: '/favicon.svg',
      });
      note.onclick = () => {
        window.focus();
        openRef.current(run);
        note.close();
      };
    }
  }, [runs]);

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
