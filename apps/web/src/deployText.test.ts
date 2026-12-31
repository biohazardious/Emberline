import type { Deployment } from '@emberline/protocol';
import { describe, expect, it } from 'vitest';
import { deploymentText, isOpen } from './deployText';

const deployment = (patch: Partial<Deployment>): Deployment => ({
  id: 1,
  projectId: 'p',
  serverName: 'Home',
  place: 'Home',
  commit: 'a'.repeat(40),
  subject: 'Add a theme',
  state: 'live',
  phase: null,
  left: null,
  error: null,
  missing: [],
  hasLog: false,
  createdAt: '2026-12-24T10:00:00.000Z',
  finishedAt: null,
  ...patch,
});

describe('how a deploy stands', () => {
  it('says what it is doing, and where it runs', () => {
    expect(deploymentText(deployment({ state: 'sending' }))).toBe('Sending the files…');
    expect(deploymentText(deployment({ state: 'running', phase: 'command' }))).toBe('Running the command…');
    expect(deploymentText(deployment({}))).toBe('It runs on Home.');
    expect(isOpen(deployment({ state: 'running' }))).toBe(true);
    expect(isOpen(deployment({ state: 'failed' }))).toBe(false);
  });

  it('always says what is left on the server after a failure', () => {
    const failed = { state: 'failed', error: 'The address did not answer.' } as const;
    expect(deploymentText(deployment({ ...failed, left: 'restored' }))).toBe(
      'The address did not answer. The version from before is back and runs.',
    );
    for (const left of ['untouched', 'broken', 'first', 'unknown', null] as const)
      expect(deploymentText(deployment({ ...failed, left })).length).toBeGreaterThan(
        failed.error.length + 10,
      );
  });
});
