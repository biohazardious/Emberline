import { afterEach, beforeEach, expect, it } from 'vitest';
import { projects, runEvents, runs } from './db/schema.js';
import { createTestApp, type TestApp } from './test-utils.js';

let t: TestApp;
beforeEach(async () => {
  t = await createTestApp();
  const at = new Date();
  t.db.insert(projects).values({ id: 'p', slug: 'p', name: 'p', path: '/p', createdAt: at }).run();
  for (const id of ['old', 'now'])
    t.db
      .insert(runs)
      .values({
        id,
        projectId: 'p',
        agent: 'claude',
        state: id === 'now' ? 'working' : 'done',
        worktreePath: '/w',
        hookTokenHash: id,
        stateChangedAt: at,
        createdAt: at,
      })
      .run();
});
afterEach(() => t.close());

const call = (runId: string, type: string, ageMs = 0) =>
  t.db
    .insert(runEvents)
    .values({
      runId,
      type,
      ts: new Date(Date.now() - ageMs),
      source: 'hook',
      payload: { tool_name: 'mcp__playwright__browser_click', tool_input_summary: 'Save' },
    })
    .run();
const seen = () => {
  const { actions, agentActive } = t.runs.listBrowserAgentActions('p');
  return [actions.map((a) => a.runId), agentActive];
};

it('lists the browser calls of the runs, and those that come later', () => {
  expect(seen()).toEqual([[], false]);
  call('old', 'PreToolUse');
  expect(seen()).toEqual([['old'], false]);
  call('now', 'PreToolUse', 120_000);
  expect(seen()).toEqual([['now', 'old'], false]);
  call('now', 'PostToolUse');
  expect(seen()).toEqual([['now', 'old'], true]);
  expect(seen()).toEqual([['now', 'old'], true]);
});
