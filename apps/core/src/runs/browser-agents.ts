import type { RunBrowserMode } from '@emberline/protocol';
import { browsableHref } from '../factory/browser-daemon.js';

export const BROWSER_AGENT_WINDOW_MS = 60_000;
/** The newest tool calls of a run that are looked through for one in that time. */
export const BROWSER_AGENT_EVENTS = 200;

/** A tool call that drives a browser: Playwright MCP, or a Bash command that runs Playwright or Chromium. */
export function isBrowserToolCall(toolName: string, detail: string): boolean {
  return (
    toolName.startsWith('mcp__playwright__') || (toolName === 'Bash' && /playwright|chromium/i.test(detail))
  );
}

export interface BrowserToolCall {
  projectId: string;
  toolName: string;
  detail: string;
  at: number;
}

/** Projects with a browser tool call in the last BROWSER_AGENT_WINDOW_MS before `now`. */
export function browserAgentProjects(calls: readonly BrowserToolCall[], now: number): Set<string> {
  return new Set(browserAgentActivity(calls, now).keys());
}

export interface BrowserAgentActivity {
  /** The URL of the project's newest `browser_navigate` call in the window; null when none. */
  lastUrl: string | null;
}

export const NAVIGATE_TOOL = 'mcp__playwright__browser_navigate';

/** The URL a Playwright MCP `browser_navigate` call opens, from its summary (`url: … · …`). */
export function navigateUrl(c: Pick<BrowserToolCall, 'toolName' | 'detail'>): string | null {
  if (c.toolName !== NAVIGATE_TOOL) return null;
  const m = /^url: (.+?)(?: · |$)/.exec(c.detail);
  return m ? browsableHref(m[1]!) : null;
}

/** The app at an address, as the daemon's pickRunTab tells them apart: the static demos share an origin. */
export function browserAppOf(url: string): string {
  const { origin, pathname } = new URL(url);
  return origin + (/^\/api\/demo\/[^/]+/.exec(pathname)?.[0] ?? '');
}

/**
 * Per project with a browser tool call in the last BROWSER_AGENT_WINDOW_MS before `now`: the URL
 * its agent navigated to last (the Live Browser follows the tab at that URL).
 */
export function browserAgentActivity(
  calls: readonly BrowserToolCall[],
  now: number,
): Map<string, BrowserAgentActivity> {
  const out = new Map<string, BrowserAgentActivity & { at: number }>();
  for (const c of calls) {
    if (now - c.at > BROWSER_AGENT_WINDOW_MS || !isBrowserToolCall(c.toolName, c.detail)) continue;
    const entry = out.get(c.projectId) ?? { lastUrl: null, at: -Infinity };
    const url = navigateUrl(c);
    if (url && c.at >= entry.at) {
      entry.lastUrl = url;
      entry.at = c.at;
    }
    out.set(c.projectId, entry);
  }
  return new Map([...out].map(([id, { lastUrl }]) => [id, { lastUrl }]));
}

/** The `preview` tool of `emberline-mcp`: the agent waits while the app starts. */
const PREVIEW_TOOL = 'mcp__emberline__preview';
/** So long after a step in the browser the agent still counts as in it, also with a look at a file in between. */
const BETWEEN_STEPS_MS = 15_000;

export interface RunToolEvent {
  type: string;
  toolName: string;
  detail: string;
  at: number;
}

/** Where a run is with the browser, from its tool events (newest first). */
export function runBrowserMode(
  run: { hasTools: boolean; ended: boolean; working: boolean; steps: number },
  events: readonly RunToolEvent[],
  now: number,
): RunBrowserMode {
  if (!run.hasTools && run.steps === 0) return 'no_tools';
  if (run.ended) return run.steps > 0 ? 'finished' : 'never_used';
  if (!run.working) return 'waiting';
  const newest = events[0];
  const open = newest?.type === 'PreToolUse';
  if (open && newest.toolName === PREVIEW_TOOL) return 'preparing';
  if (run.steps === 0) return 'not_opened';
  const inBrowser = (e: RunToolEvent) => isBrowserToolCall(e.toolName, e.detail);
  if (newest && inBrowser(newest)) return open || now - newest.at <= BETWEEN_STEPS_MS ? 'using' : 'thinking';
  return events.some((e) => inBrowser(e) && now - e.at <= BETWEEN_STEPS_MS) ? 'using' : 'elsewhere';
}
