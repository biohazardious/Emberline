import type { Run } from '@emberline/protocol';
import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import { failureFetchNeeded } from './components/run/runEvents';
import { RunFailureBanner } from './components/run/RunFailureBanner';
import { renderStatic } from './staticRender';

const run = (over: Partial<Run>) =>
  ({
    id: 'r1',
    agent: 'claude',
    state: 'failed',
    cancelled: false,
    stateChangedAt: '2026-10-22T00:00:00Z',
    status: { reason: 'failed', detail: null },
    ...over,
  }) as Run;

describe('RunFailureBanner', () => {
  it('shows the failure of a run that failed by itself', () => {
    expect(renderStatic(createElement(RunFailureBanner, { run: run({}) }))).toContain('run-failure-banner');
  });

  it('says in words what happened when a person can solve it', () => {
    const status = { reason: 'failed', cause: 'sign_in', detail: 'Codex is not signed in.' } as Run['status'];
    const html = renderStatic(createElement(RunFailureBanner, { run: run({ status }) }));
    expect(html).toContain('Codex is not signed in.');
    expect(html).toContain('What the agent reported');
  });

  it('shows nothing for a run the person stopped (failed + cancelled)', () => {
    expect(renderStatic(createElement(RunFailureBanner, { run: run({ cancelled: true }) }))).toBe('');
  });
});

describe('failureFetchNeeded', () => {
  it('fetches the events of a run that failed by itself', () => {
    expect(failureFetchNeeded(run({}))).toBe(true);
  });

  it('skips the fetch for a run the person stopped, and for a run that did not fail', () => {
    expect(failureFetchNeeded(run({ cancelled: true }))).toBe(false);
    expect(failureFetchNeeded(run({ state: 'working' }))).toBe(false);
    expect(failureFetchNeeded(run({ state: 'done' }))).toBe(false);
  });
});
