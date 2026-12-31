/** Where a run is with the browser, in words, and whether the live picture is its page. */
import {
  type BrowserCheckResult,
  type BrowserViewportSnapshot,
  type Run,
  type RunBrowser,
  UNSEEN_CHECK_SUMMARY,
} from '@emberline/protocol';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { formatAgentDisplayName } from './agentLabel';
import { api } from './api';
import { browserStepText } from './containerPreview';
import { t } from './i18n';
import { statusLine } from './runStatus';
import { timeAgo } from './time';

const LIVE_MS = 2_500;
/** So long after its last step another run still counts as in the browser. */
const OTHER_RUN_MS = 60_000;

export const CHECK_OUTCOMES: Record<BrowserCheckResult['outcome'], string> = {
  passed: t('The check passed'),
  problems: t('Problems found'),
  not_tested: t('The app was not tested'),
};

/** What the check says of itself. The agent's own words stay as they are, in whatever language. */
export const checkSummary = ({ summary }: Pick<BrowserCheckResult, 'summary'>): string =>
  summary === UNSEEN_CHECK_SUMMARY ? t(summary) : summary;

/** The page now. A picture that `before` has already is not downloaded again. */
export async function browserSnapshot(
  projectId: string,
  query: string,
  before: BrowserViewportSnapshot | null | undefined,
): Promise<BrowserViewportSnapshot> {
  const have = before?.imageDataUrl && before.pictureId ? `&have=${before.pictureId}` : '';
  const now = await api<BrowserViewportSnapshot>(
    `/api/projects/${projectId}/browser-viewport?${query}${have}`,
  );
  return now.pictureSame && before ? { ...now, imageDataUrl: before.imageDataUrl } : now;
}

export function useRunBrowser(run: Run | undefined, shown = true): UseQueryResult<RunBrowser> {
  return useQuery({
    queryKey: ['run-browser', run?.id, run?.stateChangedAt],
    queryFn: () => api<RunBrowser>(`/api/runs/${run!.id}/browser`),
    enabled: run !== undefined && shown,
    retry: false,
    placeholderData: (before, query) => (query?.queryKey[1] === run?.id ? before : undefined),
    refetchInterval: run?.status.kind === 'working' ? LIVE_MS : false,
  });
}

export interface BrowserStateText {
  /** `live`: in the browser. `busy`: at work elsewhere. `still`: nothing moves. `off`: it won't come. */
  tone: 'live' | 'busy' | 'still' | 'done' | 'off';
  label: string;
  detail: string;
}

export function browserStateText(
  run: Pick<Run, 'agent' | 'status'>,
  browser: RunBrowser,
  now: number,
): BrowserStateText {
  const latest = browser.recent[0];
  const agent = formatAgentDisplayName(run.agent);
  switch (browser.mode) {
    case 'using':
      return {
        tone: 'live',
        label: t('Using the browser'),
        detail: latest
          ? `${browserStepText(latest)}, ${timeAgo(latest.timestamp, now)}`
          : t('The agent is on the page now.'),
      };
    case 'thinking':
      return {
        tone: 'still',
        label: t('Thinking about the next step'),
        detail: latest
          ? t('Last in the browser: {step}, {ago}. No step is running now.', {
              step: browserStepText(latest),
              ago: timeAgo(latest.timestamp, now),
            })
          : t('No step is running now.'),
      };
    case 'elsewhere':
      return {
        tone: 'busy',
        label: t('Working outside the browser'),
        detail: latest
          ? t('It last used the browser {ago}.', { ago: timeAgo(latest.timestamp, now) })
          : t('It used the browser earlier.'),
      };
    case 'preparing':
      return {
        tone: 'busy',
        label: t('Starting the app'),
        detail: t('The browser opens when the app answers. Building a container can take a few minutes.'),
      };
    case 'not_opened':
      return {
        tone: 'busy',
        label: t('Not in the browser yet'),
        detail: t('The agent is still getting ready. The page shows here once it opens the app.'),
      };
    case 'waiting':
      return {
        tone: 'still',
        label: run.status.kind === 'needs_you' ? t('Waiting for you') : t('Waiting'),
        detail: statusLine(run.status, now),
      };
    case 'finished':
      return {
        tone: 'done',
        label: t('Finished in the browser'),
        detail:
          browser.steps === 1
            ? t('The agent took 1 step in the browser.')
            : t('The agent took {n} steps in the browser.', { n: browser.steps }),
      };
    case 'never_used':
      return {
        tone: 'off',
        label: t('Never opened the browser'),
        detail: t('The agent finished without looking at the app, so its result rests on code and commands.'),
      };
    case 'no_tools':
      return {
        tone: 'off',
        label: t('This run has no browser'),
        detail:
          run.agent !== 'aider'
            ? t(
                'The run started without browser tools. Check that Playwright is on for its role in Settings.',
              )
            : t(
                "{agent} can't use the live browser, so it works with code and commands. Run the check with another agent to watch it here.",
                { agent },
              ),
      };
  }
}

/**
 * Why the live picture is not this run's page, or null when it is. The view shows one browser tab per
 * project: the agent's while it uses the browser, else the project's own.
 */
export function notThisRunsPage(
  runId: string,
  snap: Pick<BrowserViewportSnapshot, 'ofRun' | 'following' | 'canFollow' | 'agentActions' | 'capturedAt'>,
): 'own_tab' | 'other_run' | null {
  if (snap.ofRun) return null;
  if (!snap.following) return snap.canFollow ? 'own_tab' : 'other_run';
  const [newest, ...before] = snap.agentActions ?? [];
  if (!newest) return null;
  // Another run in the browser as well: the view may be on its page, whoever acted last.
  const since = Date.parse(snap.capturedAt) - OTHER_RUN_MS;
  const other =
    newest.runId !== runId || before.some((a) => a.runId !== runId && Date.parse(a.timestamp) > since);
  return other ? 'other_run' : null;
}
