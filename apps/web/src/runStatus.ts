/** What a run's status says in words; the mark and label beside it are `components/RunStatus`. */
import {
  BROWSER_CHECK_HOLDS,
  GROUP_PLAN_HOLDS,
  parseTokenLimitDetail,
  PLAN_ONLY_HOLD,
  PROJECT_COST_LIMIT,
  RUN_STATUS_LABELS,
  type RunStatus,
} from '@emberline/protocol';
import { holdLabel } from './attention';
import { formatTokensCompact } from './components/quota/QuotaUsageDetails';
import { timeAgo, timeSince } from './time';
import { dateLocale, t, tc, tServer } from './i18n';

const DAY_MS = 86_400_000;

/** A clock time today, with the date when it is further away: "18:40", "Dec 24, 18:40". */
export function clockTime(iso: string, now = Date.now()): string {
  const at = new Date(iso);
  const time = at.toLocaleTimeString(dateLocale, { hour: '2-digit', minute: '2-digit' });
  const today = new Date(now).toDateString() === at.toDateString();
  if (today || (at.getTime() - now < DAY_MS / 2 && at.getTime() > now)) return time;
  return `${at.toLocaleDateString(dateLocale, { month: 'short', day: 'numeric' })}, ${time}`;
}

/** The failure type of a headless agent started outside Autonomous mode (core's `headless_needs_auto`). */
const HEADLESS_NEEDS_AUTO = t(
  'This agent runs without a terminal to answer in, so it needs Autonomous mode. Start it in Autonomous mode, or pick another agent.',
);

/** The question, reason or failure a status carries, ready to show. */
export function statusDetail(status: Pick<RunStatus, 'reason' | 'detail'>): string | null {
  if (status.detail === null || status.reason === 'cost_limit') return null;
  if (status.reason === 'failed' && status.detail === 'headless_needs_auto') return HEADLESS_NEEDS_AUTO;
  if (status.reason === 'token_limit') {
    const pause = parseTokenLimitDetail(status.detail);
    return pause
      ? t('This task has used {used} tokens. Go on, and it asks again after {limit} more.', {
          used: formatTokensCompact(pause.usedTokens),
          limit: formatTokensCompact(pause.limitTokens),
        })
      : null;
  }
  return status.reason === 'held' ? holdLabel(status.detail) : tServer(status.detail);
}

/** One short line under a run's title: what it asks, does or waits for, and until when. */
export function statusLine(status: RunStatus, now = Date.now()): string {
  const ago = timeAgo(status.since, now);
  switch (status.reason) {
    case 'question':
      if (status.cause) return t('Could not go on {ago}', { ago });
      return t('Asked a question {ago}', { ago });
    case 'permission':
      return t('Asked for permission {ago}', { ago });
    case 'stalled':
      return t('No sign of progress since {clockTime}', { clockTime: clockTime(status.since, now) });
    case 'token_limit':
      return t('Paused at its token limit {ago}', { ago });
    case 'held':
      return BROWSER_CHECK_HOLDS.has(status.detail ?? '') ||
        GROUP_PLAN_HOLDS.has(status.detail ?? '') ||
        status.detail === PLAN_ONLY_HOLD
        ? t('{result}, {ago}', { result: holdLabel(status.detail!), ago })
        : t('Held before the merge {ago}', { ago });
    case 'blocked':
      return t('Reported a blocker {ago}', { ago });
    case 'failed':
      return t('Failed {ago}', { ago });
    case 'finished':
      return t('Finished {ago}', { ago });
    case 'compare':
      return t('Finished {ago}, ready to compare', { ago });
    case 'starting':
      return t('Starting');
    case 'running':
      return t('Working for {duration}', { duration: timeSince(status.since, now) });
    case 'checks':
      return t('Running its checks');
    case 'finishing':
      return t('Waits until you let new work start again');
    case 'disk':
      return t("Waits for room on the server's disk");
    case 'slot':
      return t('Waits for a free slot');
    case 'usage_limit':
      return status.until
        ? t('Usage limit, continues at {clockTime}', { clockTime: clockTime(status.until, now) })
        : t('Usage limit, continues when it resets');
    case 'cost_limit':
      if (status.detail === PROJECT_COST_LIMIT) return t("The project's monthly cost limit is reached");
      return status.until
        ? t('Monthly cost limit reached, continues on {day}', {
            day: new Date(status.until).toLocaleDateString(dateLocale, { day: 'numeric', month: 'long' }),
          })
        : t('Monthly cost limit reached');
    case 'server_away':
      return status.until
        ? t('Model server does not answer, tries again at {clockTime}', {
            clockTime: clockTime(status.until, now),
          })
        : t('Model server does not answer, tries again soon');
    case 'server_busy':
      return t('Waits for a place on {detail}', { detail: status.detail ?? t('its model server') });
    case 'retry':
      return status.until
        ? t('Provider error, tries again at {clockTime}', { clockTime: clockTime(status.until, now) })
        : t('Provider error, tries again soon');
    case 'checks_retry':
      return status.until
        ? t('Checks could not run, tries again at {clockTime}', { clockTime: clockTime(status.until, now) })
        : t('Checks could not run, tries again soon');
    case 'goes_on':
      return t('Goes on by itself in a moment');
    case 'dependency':
      return status.detail
        ? t('Starts after {detail}', { detail: status.detail })
        : t('Starts after another task');
    case 'reminder':
      return status.until
        ? t('Reminds you at {clockTime}', { clockTime: clockTime(status.until, now) })
        : t('Reminds you later');
    case 'first_message':
      return t('Waits for your first message');
    case 'other_agent':
      return t('Finished {ago}, waits for the other agent', { ago });
    case 'merged':
      return t('Merged {ago}', { ago });
    case 'merged_automatically':
      return status.seen ? t('Merged {ago}', { ago }) : t('Merged automatically');
    case 'dismissed':
      return t('Closed without merging {ago}', { ago });
    case 'planned':
      return t('Planned {ago}', { ago });
    case 'undone':
      return t('Merge undone {ago}', { ago });
    case 'stopped':
      return t('Stopped {ago}', { ago });
    case 'handed_off':
      return t('Handed off to another agent');
    case 'superseded':
      return t('Replaced by a newer run');
    case 'not_kept':
      return t('Result not kept');
    case 'closed':
      return tc('run', 'Closed');
    case 'failed_earlier':
      return t('Failed {ago}', { ago });
  }
}

/** Done, but not with a merge or in Plan: it was stopped, closed or replaced. */
export const endedWithoutMerge = ({ kind, reason }: Pick<RunStatus, 'kind' | 'reason'>): boolean =>
  kind === 'done' && !['merged', 'merged_automatically', 'planned'].includes(reason);

/** The status in one or two words. Only work that was merged, or is in Plan, is called done. */
export function statusName(status: Pick<RunStatus, 'kind' | 'reason'>): string {
  if (!endedWithoutMerge(status)) return t(RUN_STATUS_LABELS[status.kind]);
  if (status.reason === 'stopped') return t('Stopped');
  if (status.reason === 'failed_earlier') return t('Failed');
  return tc('run', 'Closed');
}

/** The label with its line, for a tooltip or a screen reader where only the mark is shown. */
export const statusSummary = (status: RunStatus, now = Date.now()): string =>
  `${statusName(status)}: ${statusLine(status, now)}`;
