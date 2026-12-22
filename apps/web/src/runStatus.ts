/** What a run's status says in words; the mark and label beside it are `components/RunStatus`. */
import { RUN_STATUS_LABELS, type RunStatus } from '@emberline/protocol';
import { holdLabel } from './attention';
import { timeAgo } from './time';

const DAY_MS = 86_400_000;

/** A clock time today, with the date when it is further away: "18:40", "Dec 24, 18:40". */
export function clockTime(iso: string, now = Date.now()): string {
  const at = new Date(iso);
  const time = at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const today = new Date(now).toDateString() === at.toDateString();
  if (today || (at.getTime() - now < DAY_MS / 2 && at.getTime() > now)) return time;
  return `${at.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${time}`;
}

/** The failure type of a headless agent started outside Autonomous mode (core's `headless_needs_auto`). */
const HEADLESS_NEEDS_AUTO =
  'This agent runs without a terminal to answer in, so it needs Autonomous mode. Start it in Autonomous mode, or pick another agent.';

/** The question, reason or failure a status carries, ready to show. */
export function statusDetail(status: Pick<RunStatus, 'reason' | 'detail'>): string | null {
  if (status.detail === null) return null;
  if (status.reason === 'failed' && status.detail === 'headless_needs_auto') return HEADLESS_NEEDS_AUTO;
  return status.reason === 'held' ? holdLabel(status.detail) : status.detail;
}

/** One short line under a run's title: what it asks, does or waits for, and until when. */
export function statusLine(status: RunStatus, now = Date.now()): string {
  const ago = timeAgo(status.since, now);
  switch (status.reason) {
    case 'question':
      return `Asked a question ${ago}`;
    case 'permission':
      return `Asked for permission ${ago}`;
    case 'stalled':
      return `No sign of progress since ${clockTime(status.since, now)}`;
    case 'held':
      return `Held before the merge ${ago}`;
    case 'blocked':
      return `Reported a blocker ${ago}`;
    case 'failed':
      return `Failed ${ago}`;
    case 'finished':
      return `Finished ${ago}`;
    case 'starting':
      return 'Starting';
    case 'running':
      return `Working for ${ago.replace(' ago', '')}`;
    case 'checks':
      return 'Running its checks';
    case 'slot':
      return 'Waits for a free slot';
    case 'usage_limit':
      return status.until
        ? `Usage limit, continues at ${clockTime(status.until, now)}`
        : 'Usage limit, continues when it resets';
    case 'server_away':
      return status.until
        ? `Model server does not answer, tries again at ${clockTime(status.until, now)}`
        : 'Model server does not answer, tries again soon';
    case 'server_busy':
      return `Waits for a place on ${status.detail ?? 'its model server'}`;
    case 'retry':
      return status.until
        ? `Provider error, tries again at ${clockTime(status.until, now)}`
        : 'Provider error, tries again soon';
    case 'dependency':
      return status.detail ? `Starts after ${status.detail}` : 'Starts after another task';
    case 'first_message':
      return 'Waits for your first message';
    case 'merged':
      return `Merged ${ago}`;
    case 'merged_automatically':
      return status.seen ? `Merged ${ago}` : 'Merged automatically';
    case 'dismissed':
      return `Closed without merging ${ago}`;
    case 'stopped':
      return `Stopped ${ago}`;
    case 'handed_off':
      return 'Handed off to another agent';
    case 'superseded':
      return 'Replaced by a newer run';
    case 'closed':
      return 'Closed';
    case 'failed_earlier':
      return `Failed ${ago}`;
  }
}

/** The label with its line, for a tooltip or a screen reader where only the mark is shown. */
export const statusSummary = (status: RunStatus, now = Date.now()): string =>
  `${RUN_STATUS_LABELS[status.kind]}: ${statusLine(status, now)}`;
