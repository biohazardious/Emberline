import type { PushLog } from '@emberline/protocol';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PushOutput } from './components/PushOutput';
import { saysWhy, shownPushLog } from './hooks/usePushLog';

const now = Date.parse('2027-01-01T12:00:00Z');
const log = (over: Partial<PushLog> = {}): PushLog => ({
  id: 'a',
  state: 'done',
  branch: 'main',
  commit: '0123456',
  reason: null,
  startedAt: '2027-01-01T11:58:00Z',
  endedAt: '2027-01-01T11:59:00Z',
  lines: [{ text: '$ git push origin main', git: false }],
  ...over,
});
const at = { asked: false, before: null, closed: null, now };
const html = (l: PushLog) =>
  renderToStaticMarkup(createElement(PushOutput, { log: l, onClose: () => undefined }));

describe('the output of a push', () => {
  it('shows a push that runs or has just ended, also after the page was loaded again', () => {
    expect(shownPushLog(null, at)).toBeNull();
    expect(shownPushLog(log({ state: 'running', endedAt: null }), at)?.id).toBe('a');
    expect(shownPushLog(log(), at)?.id).toBe('a');
    expect(shownPushLog(log({ endedAt: '2027-01-01T11:57:00Z' }), at)).toBeNull();
    expect(shownPushLog(log(), { ...at, closed: 'a' })).toBeNull();
  });

  it('never shows the push before as the one just asked for', () => {
    expect(shownPushLog(log(), { ...at, asked: true, before: 'a' })).toMatchObject({
      id: '',
      state: 'running',
    });
    expect(shownPushLog(log({ id: 'b' }), { ...at, asked: true, before: 'a' })?.id).toBe('b');
  });

  it('ends with the branch and commit, or with the reason', () => {
    expect(html(log())).toContain('Pushed: main on origin is at 0123456.');
    const failed = html(log({ state: 'failed', reason: 'forge.test did not answer within 15 s.' }));
    expect(failed).toContain('Not pushed: forge.test did not answer within 15 s.');
    expect(failed).toContain('role="alert"');
  });

  it('knows an error the output already tells, with and without what it is about', () => {
    const failed = log({ state: 'failed', reason: 'forge.test stopped answering.' });
    expect(saysWhy(failed, 'Push failed: forge.test stopped answering.')).toBe(true);
    expect(saysWhy(failed, 'forge.test stopped answering.')).toBe(true);
    expect(saysWhy(failed, 'Something else')).toBe(false);
    expect(saysWhy(log(), 'forge.test stopped answering.')).toBe(false);
    expect(saysWhy(null, undefined)).toBe(false);
  });
});
