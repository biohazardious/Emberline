import { describe, expect, it } from 'vitest';
import { RUN_STATUS_KINDS, RUN_STATUS_LABELS, rollupStatus, runStatusAction } from './api/run-status.js';

describe('run status', () => {
  it('rolls up to the most urgent status', () => {
    expect(rollupStatus(['done', 'working', 'ready'])).toBe('ready');
    expect(rollupStatus(['waiting', 'needs_you', 'ready'])).toBe('needs_you');
    expect(rollupStatus(['done', 'waiting'])).toBe('waiting');
    expect(rollupStatus([])).toBeNull();
  });

  it('asks for exactly one action, and only when a person has to act', () => {
    expect(runStatusAction({ kind: 'needs_you', reason: 'question' })).toBe('answer');
    expect(runStatusAction({ kind: 'needs_you', reason: 'permission' })).toBe('answer');
    expect(runStatusAction({ kind: 'needs_you', reason: 'held' })).toBe('fix');
    expect(runStatusAction({ kind: 'ready', reason: 'finished' })).toBe('review');
    for (const kind of ['working', 'waiting', 'done'] as const)
      expect(runStatusAction({ kind, reason: 'running' })).toBeNull();
  });

  it('has a label for every status', () => {
    expect(Object.keys(RUN_STATUS_LABELS)).toEqual([...RUN_STATUS_KINDS]);
  });
});
