import type { RunEvent } from '@emberline/protocol';
import { describe, expect, it } from 'vitest';
import { extractFailureDetails, handoffTarget, payloadSummary } from './components/run/runEvents';
import { conflictEventInfo } from './components/RunOutcome';

describe('payloadSummary', () => {
  it('shows why a merge failed', () => {
    expect(
      payloadSummary({ summary: 'fatal: .git/index: index file open failed: Permission denied' }).detail,
    ).toBe('fatal: .git/index: index file open failed: Permission denied');
  });

  it('prefers the message over the summary', () => {
    expect(payloadSummary({ message: 'the message', summary: 'the summary' }).detail).toBe('the message');
  });
});

describe('conflictEventInfo & handoffTarget', () => {
  it('extracts files and commit sha for conflict_auto_resolved', () => {
    const info = conflictEventInfo('conflict_auto_resolved', {
      files: ['Makefile', '.github/workflows/ci.yml'],
      commitSha: '9a8b7c6d5e4f',
    });
    expect(info).toEqual({
      type: 'conflict_auto_resolved',
      summary: 'Auto-resolved additive conflicts in 2 files (9a8b7c6)',
      files: ['Makefile', '.github/workflows/ci.yml'],
      unresolved: [],
      commitSha: '9a8b7c6d5e4f',
      mainHead: null,
      resolverRunId: null,
      gateFailure: null,
    });
  });

  it('extracts message, files, unresolved and gateFailure for conflict_heal_failed', () => {
    const info = conflictEventInfo('conflict_heal_failed', {
      reason: 'gate_failed',
      files: ['Makefile', 'apps/core/src/index.ts'],
      unresolved: ['apps/core/src/index.ts'],
      message: 'Build gate failed after auto-resolving additive hunks',
      gateFailure: 'tsc exited with code 2',
    });
    expect(info).toEqual({
      type: 'conflict_heal_failed',
      summary: 'Build gate failed after auto-resolving additive hunks',
      files: ['Makefile', 'apps/core/src/index.ts'],
      unresolved: ['apps/core/src/index.ts'],
      commitSha: null,
      mainHead: null,
      resolverRunId: null,
      gateFailure: 'tsc exited with code 2',
    });
  });

  it('extracts conflicts list and links the resolver run for conflict_resolver_started', () => {
    const payload = {
      runId: 'run-resolver-88',
      conflicts: ['Makefile', 'ci.yml'],
      mainHead: '1234567890abcdef',
    };
    const info = conflictEventInfo('conflict_resolver_started', payload);
    expect(info).toEqual({
      type: 'conflict_resolver_started',
      summary: 'Started resolver run for 2 conflicted files against 1234567',
      files: ['Makefile', 'ci.yml'],
      unresolved: [],
      commitSha: null,
      mainHead: '1234567890abcdef',
      resolverRunId: 'run-resolver-88',
      gateFailure: null,
    });

    const ev: RunEvent = {
      id: 7,
      runId: 'run-1',
      ts: '2026-11-12T00:00:00.000Z',
      source: 'system',
      type: 'conflict_resolver_started',
      state: null,
      payload,
    };
    expect(handoffTarget(ev)).toBe('run-resolver-88');
  });

  it('returns null for unrelated timeline events', () => {
    expect(conflictEventInfo('tool_use', { files: ['a.ts'] })).toBeNull();
  });
});

describe('extractFailureDetails', () => {
  const event = (type: string, state: RunEvent['state'], payload: unknown): RunEvent => ({
    id: 1,
    runId: 'r',
    ts: '2026-12-23T00:00:00.000Z',
    source: 'system',
    type,
    state,
    payload,
  });
  const note = event('model_unresolved', null, { message: 'Copilot does not list the model opus' });

  it('names the runner restart, not an earlier note, when the session was lost', () => {
    const { reason, needsAuth } = extractFailureDetails(
      [note, event('session_lost', 'failed', {})],
      'copilot',
    );
    expect(reason).toBe('Its session ended when the runner restarted.');
    expect(needsAuth).toBe(false);
  });

  it('leaves tool calls and notes out of the reason', () => {
    const tool = event('PostToolUse', null, { message: 'read_file: src/login.ts' });
    const { reason, needsAuth } = extractFailureDetails(
      [note, tool, event('process_exited', 'failed', { exitCode: 1 })],
      'copilot',
    );
    expect(reason).toBe('GitHub Copilot process exited unexpectedly with exit code 1.');
    expect(needsAuth).toBe(false);
  });

  it('reads what the agent said when it failed, and the exit code that followed', () => {
    const { reason, exitCode } = extractFailureDetails(
      [
        event('StopFailure', 'failed', { error: 'cli_exit', error_details: 'ERROR: not supported' }),
        event('process_exited', null, { exitCode: 1 }),
      ],
      'codex',
    );
    expect(reason).toBe('ERROR: not supported');
    expect(exitCode).toBe(1);
  });

  it('does not take the reason of an earlier turn', () => {
    const { reason } = extractFailureDetails(
      [
        event('StopFailure', 'failed', { error_details: 'an old error' }),
        event('resumed', 'working', null),
        event('process_exited', 'failed', { exitCode: 2 }),
      ],
      'codex',
    );
    expect(reason).toContain('exit code 2');
  });
});
