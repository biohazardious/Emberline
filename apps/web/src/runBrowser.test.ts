import type { BrowserAgentAction } from '@emberline/protocol';
import { describe, expect, it } from 'vitest';
import { notThisRunsPage } from './runBrowser';

const AT = Date.parse('2026-12-23T18:00:00Z');
const step = (runId: string, secondsAgo: number): BrowserAgentAction => ({
  id: secondsAgo,
  runId,
  runTitle: null,
  persona: 'qa',
  toolName: 'browser_click',
  summary: '',
  timestamp: new Date(AT - secondsAgo * 1000).toISOString(),
});
const snap = (agentActions: BrowserAgentAction[], more: object = {}) => ({
  following: true,
  capturedAt: new Date(AT).toISOString(),
  agentActions,
  ...more,
});

describe("whether the live picture is the run's own page", () => {
  it('is certain when the browser found that page, whoever acted last', () => {
    expect(notThisRunsPage('a', snap([step('b', 1), step('a', 2)], { ofRun: true }))).toBeNull();
    expect(notThisRunsPage('a', snap([], { ofRun: true, following: false }))).toBeNull();
  });

  it('is not claimed while another run was in the browser within the last minute', () => {
    expect(notThisRunsPage('a', snap([step('a', 1), step('b', 5)]))).toBe('other_run');
    expect(notThisRunsPage('a', snap([step('b', 1)]))).toBe('other_run');
    expect(notThisRunsPage('a', snap([step('a', 1), step('b', 90)]))).toBeNull();
  });

  it("says when the view stays on the project's own tab", () => {
    expect(notThisRunsPage('a', snap([step('a', 1)], { following: false, canFollow: true }))).toBe('own_tab');
  });
});
