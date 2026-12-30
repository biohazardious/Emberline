/** What Home shows: every run once, in the group of its status. */
import {
  BROWSER_CHECK_HOLDS,
  HOLD_LABELS,
  PLAN_ONLY_HOLD,
  holdLabelOf,
  type Run,
  RUN_STATUS_KINDS,
  type RunStatusKind,
  runStatusAction,
} from '@emberline/protocol';
import { dayName } from './time';
import { t } from './i18n';

/** Home lists this many finished runs until it is asked for all of them. */
export const DONE_SHOWN = 8;

export interface HomeGroup {
  kind: RunStatusKind;
  runs: Run[];
}

const time = (run: Run) => Date.parse(run.status.since);
/** Work that was merged without anyone looking comes first until someone has. */
const unseenMerge = (run: Run) => run.status.reason === 'merged_automatically' && !run.status.seen;

/** What waits for a person: first what holds up the most tasks, then the oldest. */
const waitingFirst = (a: Run, b: Run) => (b.holdsUp ?? 0) - (a.holdsUp ?? 0) || time(a) - time(b);

/** A run another one took over from is that one's history, and a result nobody kept is gone. */
const replaced = (run: Run) => ['handed_off', 'superseded', 'not_kept'].includes(run.status.reason);

/**
 * The groups that have runs, most urgent first. What waits for you begins with what holds up the most
 * tasks, then the oldest, so nothing waits forever; finished work is newest first.
 */
export function homeGroups(runs: readonly Run[], projectId?: string | null): HomeGroup[] {
  const scoped = runs.filter((r) => (!projectId || r.projectId === projectId) && !replaced(r));
  return RUN_STATUS_KINDS.map((kind) => ({
    kind,
    runs: scoped
      .filter((r) => r.status.kind === kind)
      .sort((a, b) =>
        kind === 'done'
          ? Number(unseenMerge(b)) - Number(unseenMerge(a)) || time(b) - time(a)
          : waitingFirst(a, b),
      ),
  })).filter((g) => g.runs.length > 0);
}

/** Finished work by the day it ended, the newest day first; within a day the order stays. */
export function byDay(runs: readonly Run[], now: number): { day: string; runs: Run[] }[] {
  const days = new Map<string, Run[]>();
  for (const run of runs) {
    const day = dayName(run.status.since, now);
    days.set(day, [...(days.get(day) ?? []), run]);
  }
  const newest = (list: Run[]) => Math.max(...list.map(time));
  return [...days]
    .map(([day, list]) => ({ day, runs: list }))
    .sort((a, b) => newest(b.runs) - newest(a.runs));
}

/** The run asks something, also while the person lets the question rest. */
export const asksYou = ({ status }: Run): boolean =>
  status.kind === 'needs_you' || status.reason === 'reminder';

/** The one count: runs that only a person can move on, in every project. */
export const needsYouRuns = (runs: readonly Run[]): Run[] =>
  runs.filter((r) => r.status.kind === 'needs_you').sort(waitingFirst);

/** The runs an agent is working on now, also while it waits for your answer: the Running page and its count. */
export const liveRuns = (runs: readonly Run[]): Run[] =>
  runs.filter((r) => !r.endedAt && (r.status.kind === 'working' || asksYou(r)));

/** The label of a row's button for a run that needs you. A check of the app that found no problem leaves nothing to fix. */
export function askLabel({ status, attention }: Run): string {
  if (status.reason === 'reminder')
    return attention?.reason === 'question' || attention?.reason === 'permission' ? t('Answer') : t('Decide');
  if (status.cause) return t('Fix');
  if (runStatusAction(status) === 'answer') return t('Answer');
  if (status.reason === 'token_limit') return t('Decide');
  if (
    status.reason === 'held' &&
    (status.detail === HOLD_LABELS.group_plan_ready || status.detail === PLAN_ONLY_HOLD)
  )
    return t('Decide');
  const checked = status.reason === 'held' && BROWSER_CHECK_HOLDS.has(status.detail ?? '');
  return checked && status.detail !== holdLabelOf('browser_check', { outcome: 'problems' })
    ? t('Decide')
    : t('Fix');
}

/** Paused at the token or the cost limit, which closed its session. */
export const pausedAtLimit = ({ status, state }: Run): boolean =>
  status.reason === 'token_limit' || (status.reason === 'cost_limit' && state !== 'queued');

/** Whether a waiting run can be told to go on now instead of at its time. */
export const canResumeNow = (run: Run): boolean =>
  run.status.kind === 'waiting' &&
  ['usage_limit', 'server_away', 'retry', 'goes_on'].includes(run.status.reason);

/** Whether its agent only planned and a person can let it do the work now. */
export const canStartWork = (run: Run): boolean =>
  run.permissionMode === 'plan' &&
  run.state === 'done' &&
  !run.cancelled &&
  !run.handedOffTo &&
  (!run.endedAt || run.resumable);
