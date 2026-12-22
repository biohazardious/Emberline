import { describe, expect, it } from 'vitest';
import { awayOutcome } from './api/away.js';
import type { RunStatus } from './api/run-status.js';

const away = { from: '2026-12-01T10:00:00.000Z', to: '2026-12-01T18:00:00.000Z' };
const outcome = (kind: RunStatus['kind'], reason: RunStatus['reason'], since = '2026-12-01T12:00:00.000Z') =>
  awayOutcome({ status: { kind, reason, since, detail: null, until: null, seen: false } }, away);

describe('awayOutcome', () => {
  it('names what merged by itself, failed or waits for a person', () => {
    expect(outcome('done', 'merged_automatically')).toBe('merged');
    expect(outcome('needs_you', 'failed')).toBe('failed');
    // After a day a failure no longer asks for a person, but it still happened while they were away.
    expect(outcome('done', 'failed_earlier')).toBe('failed');
    expect(outcome('needs_you', 'question')).toBe('needs_you');
    expect(outcome('needs_you', 'held')).toBe('needs_you');
    expect(outcome('ready', 'finished')).toBe('ready');
  });

  it('leaves out what a person did, what goes on, and what a newer run replaced', () => {
    for (const reason of ['merged', 'dismissed', 'stopped', 'closed', 'handed_off', 'superseded'] as const)
      expect(outcome('done', reason)).toBeNull();
    expect(outcome('working', 'running')).toBeNull();
    expect(outcome('waiting', 'usage_limit')).toBeNull();
  });

  it('leaves out what was there before and what came after the return', () => {
    expect(outcome('ready', 'finished', '2026-12-01T09:59:59.000Z')).toBeNull();
    expect(outcome('ready', 'finished', '2026-12-01T18:00:01.000Z')).toBeNull();
  });
});
