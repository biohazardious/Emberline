/** API contracts: what a run does in the browser (`GET /api/runs/:id/browser`). */
import { z } from 'zod';
import { BrowserAgentAction } from './factory-settings.js';
import type { Language } from '../i18n/translate.js';
import { withoutProjectSummary } from './project-summary.js';

/** The first line of the task that checks an app in the browser. */
export const BROWSER_CHECK_TITLE = 'Check the app in the browser';
/** The same in the person's language: a task's title is theirs to read. */
const BROWSER_CHECK_TITLES: Readonly<Record<Language, string>> = {
  en: BROWSER_CHECK_TITLE,
  tr: 'Uygulamayı tarayıcıda dene',
};
export const browserCheckTitle = (language: Language): string => BROWSER_CHECK_TITLES[language];

/** How that task began before 0.15.0. */
const OLD_BROWSER_CHECK = '[Live Browser QA Verification]';

/**
 * The task of Live Browser's QA check, for whichever agent gets it. It names no URL: the run opens its
 * own work through the `preview` tool, which knows where the run's preview answers for the runner.
 */
export const BROWSER_CHECK_BODY = `Use the app the way a person would and report what works and what doesn't. This is a check: don't change any files.

1. Call the \`preview\` tool. It starts this run's own app if needed and returns the address to open. Without that tool, build the project and open $EMBERLINE_DEMO_URL.
2. Open that address with your browser tools (their names start with \`browser_\`) and try the main controls and flows: click, type, and look at the page after each step. If the app asks you to sign in, call the \`test_account\` tool for the login; never make one up.
3. Read the browser console for errors, and leave the app open.
4. Finish with the \`check_result\` tool: \`passed\`, \`problems\` with each problem as a finding, or \`not_tested\` with the reason. What works belongs in the summary, never in the findings.

If you have no browser tools, don't guess from the code: report \`not_tested\`, or say so in your answer.`;

/** That task as a person writes one: its title on the first line. */
export const qaRequestPrompt = (language: Language = 'en'): string =>
  `${browserCheckTitle(language)}\n\n${BROWSER_CHECK_BODY}`;

/** In another language the title counts only as the whole first line: people write such words in any task. */
function startsAsCheck(text: string): boolean {
  const [line = ''] = text.trimStart().split('\n', 1);
  const title = line.replace(/^[A-Z][A-Z0-9]*-\d+:? /, '').trim();
  return Object.values(BROWSER_CHECK_TITLES).includes(title);
}

/** Whether a run's task is a check of the app in the browser. */
export const isBrowserCheck = (run: { title: string | null; prompt: string }): boolean =>
  [run.title ?? '', withoutProjectSummary(run.prompt)].some(
    (text) => text.includes(OLD_BROWSER_CHECK) || text.includes(BROWSER_CHECK_TITLE) || startsAsCheck(text),
  );

/**
 * Where a run is with the browser:
 * - `no_tools`: its agent has no tools for the live browser, so it never shows there.
 * - `waiting`: the run is queued, or waits for a person or a limit.
 * - `preparing`: the agent asked for the app's preview, which is starting.
 * - `not_opened`: at work, and has not used the browser yet.
 * - `using`: in the browser now.
 * - `thinking`: its last step was in the browser, and the next one is a while coming.
 * - `elsewhere`: used the browser before and does something else now.
 * - `finished` / `never_used`: ended, with or without a look in the browser.
 */
export const RunBrowserMode = z.enum([
  'no_tools',
  'waiting',
  'preparing',
  'not_opened',
  'using',
  'thinking',
  'elsewhere',
  'finished',
  'never_used',
]);
export type RunBrowserMode = z.infer<typeof RunBrowserMode>;

/** How a check of the app ended (`check_result` in `emberline-mcp`, `POST /api/internal/runs/:id/check-result`). */
export const BrowserCheckResult = z.object({
  /** `not_tested`: the agent could not use the app in a browser. */
  outcome: z.enum(['passed', 'problems', 'not_tested']),
  summary: z.string().trim().max(2000).default(''),
  /** The problems, one each. */
  findings: z.array(z.string().trim().min(1).max(500)).max(20).default([]),
  /** The check stopped at a sign-in page: it had no test account, or the one it had did not work. */
  signInNeeded: z.boolean().default(false),
});
export type BrowserCheckResult = z.infer<typeof BrowserCheckResult>;

/** The summary core gives a check that passed without a look at the app; every other one is the agent's. */
export const UNSEEN_CHECK_SUMMARY =
  'The agent reported that the check passed, but it never opened the browser.';

export const RunBrowser = z.object({
  /** The run's page shows the browser: its task is a browser check, or its agent used the browser. */
  shown: z.boolean(),
  mode: RunBrowserMode,
  /** Browser steps so far; counted up to a limit. */
  steps: z.number().int(),
  /** The latest browser steps, newest first. */
  recent: z.array(BrowserAgentAction),
  /** What the agent reported at the end of its check; null before that, and for other tasks. */
  result: BrowserCheckResult.nullable(),
});
export type RunBrowser = z.infer<typeof RunBrowser>;
