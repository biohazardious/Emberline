import { afterEach, beforeEach, expect, it } from 'vitest';
import { projects, runEvents, runs } from './db/schema.js';
import { withPictureId } from './factory/browser-daemon.js';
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

it('counts the steps of a run in the browser as they come', () => {
  const steps = () => {
    const { steps: n, shown, recent } = t.runs.browserOf('now');
    return [n, shown, recent.length];
  };
  expect(steps()).toEqual([0, false, 0]);
  for (let i = 0; i < 9; i++) call('now', 'PreToolUse');
  expect(steps()).toEqual([9, true, 8]);
  call('old', 'PreToolUse');
  call('now', 'PostToolUse');
  expect(steps()).toEqual([9, true, 8]);
  call('now', 'PreToolUse');
  expect(steps()).toEqual([10, true, 8]);
  expect(t.runs.browserOf('old').steps).toBe(1);
});

it('does not send a picture again that is there already', () => {
  const snap = {
    available: true,
    source: 'cdp_live' as const,
    targetUrl: null,
    imageDataUrl: 'data:image/jpeg;base64,AAAA',
    capturedAt: '',
    message: null,
  };
  const { pictureId, imageDataUrl } = withPictureId(snap);
  expect(imageDataUrl).toBe(snap.imageDataUrl);
  expect(withPictureId(snap, pictureId)).toMatchObject({ pictureId, pictureSame: true, imageDataUrl: null });
  const other = withPictureId({ ...snap, imageDataUrl: 'data:image/jpeg;base64,AAAB' }, pictureId);
  expect(other.pictureSame).toBeUndefined();
  expect(other.imageDataUrl).toContain('AAAB');
});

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
