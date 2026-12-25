import { readFileSync } from 'node:fs';
import type { Run } from '@emberline/protocol';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setSetting } from '../db/index.js';
import { projects, quotaWindows, runs, tickets } from '../db/schema.js';
import { createTestApp, type TestApp } from '../test-utils.js';
import { PENDING_PIPELINES_KEY } from './attention.js';
import {
  closingLines,
  computeStatus,
  failureCause,
  failureText,
  NO_STATUS_FACTS,
  type StatusFacts,
} from './status.js';

const T0 = '2026-12-01T10:00:00.000Z';
const later = new Date(Date.parse(T0) + 60_000);
const earlier = new Date(Date.parse(T0) - 60_000);

const status = (run: Partial<Run>, facts: Partial<StatusFacts> = {}) =>
  computeStatus(
    {
      state: 'done',
      stateChangedAt: T0,
      attention: null,
      autoRetry: null,
      cancelled: false,
      handedOffTo: null,
      ticketId: null,
      ...run,
    },
    { ...NO_STATUS_FACTS, ...facts },
  );
const brief = (run: Partial<Run>, facts: Partial<StatusFacts> = {}) => {
  const s = status(run, facts);
  return `${s.kind}/${s.reason}`;
};
const attention = (reason: 'question' | 'failed' | 'rate_limited') => ({
  reason,
  detail: 'why',
  since: later.toISOString(),
  occurrence: `r1:${reason}:1`,
});

describe('computeStatus', () => {
  it('needs you for every attention but a usage limit, which waits with its reset time', () => {
    expect(status({ state: 'waiting_input', attention: attention('question') })).toMatchObject({
      kind: 'needs_you',
      reason: 'question',
      detail: 'why',
      since: later.toISOString(),
    });
    expect(brief({ state: 'failed', attention: attention('failed') })).toBe('needs_you/failed');
    expect(
      status(
        { state: 'rate_limited', attention: attention('rate_limited') },
        { window: { resumeAt: later, resetsAt: null } },
      ),
    ).toMatchObject({ kind: 'waiting', reason: 'usage_limit', until: later.toISOString() });
  });

  it('says what a waiting run waits for', () => {
    expect(brief({ state: 'queued' })).toBe('waiting/slot');
    expect(brief({ state: 'queued' }, { window: { resumeAt: later, resetsAt: null } })).toBe(
      'waiting/usage_limit',
    );
    expect(
      status({ state: 'rate_limited', autoRetry: { attempt: 1, max: 3, at: later.toISOString() } }),
    ).toMatchObject({ kind: 'waiting', reason: 'retry', until: later.toISOString() });
    // A limit nobody knows the end of says so instead of inventing a time.
    expect(status({ state: 'rate_limited' })).toMatchObject({ reason: 'usage_limit', until: null });
    expect(brief({ state: 'waiting_input' })).toBe('waiting/first_message');
  });

  it('works while it starts, runs, and while its finished turn is checked', () => {
    expect(brief({ state: 'starting' })).toBe('working/starting');
    expect(brief({ state: 'working' })).toBe('working/running');
    expect(brief({}, { checking: true })).toBe('working/checks');
  });

  it('is ready until merged, dismissed or sent back; opening it only marks it seen', () => {
    expect(status({})).toMatchObject({ kind: 'ready', seen: false });
    expect(status({}, { seenAt: later })).toMatchObject({ kind: 'ready', seen: true });
    expect(brief({}, { resolvedAt: later, resolution: 'merged' })).toBe('done/merged');
    expect(brief({}, { resolvedAt: later, resolution: 'dismissed' })).toBe('done/dismissed');
    expect(status({}, { mergedAutomatically: later })).toMatchObject({
      kind: 'done',
      reason: 'merged_automatically',
      since: later.toISOString(),
    });
    // A later turn opens it again, and is new again.
    expect(status({}, { seenAt: earlier, resolvedAt: earlier, resolution: 'dismissed' })).toMatchObject({
      kind: 'ready',
      seen: false,
    });
    expect(brief({ state: 'working' }, { resolvedAt: later, resolution: 'merged' })).toBe('working/running');
  });

  it('follows the ticket', () => {
    const on = (s: string, latest = true) => brief({ ticketId: 't1' }, { ticket: { status: s, latest } });
    expect(on('review')).toBe('ready/finished');
    expect(on('done')).toBe('done/closed');
    expect(on('backlog')).toBe('done/closed');
    expect(on('review', false)).toBe('done/superseded');
    expect(on('in_progress')).toBe('working/running');
    expect(brief({ ticketId: 't1' }, { ticket: { status: 'done', latest: true }, checking: true })).toBe(
      'done/closed',
    );
  });

  it('is not stopped when the factory closed its session after the work was merged or accepted', () => {
    const merged = { mergedAutomatically: later, stepFinished: true };
    expect(status({ cancelled: true }, merged)).toMatchObject({
      reason: 'merged_automatically',
      since: later.toISOString(),
    });
    expect(brief({ cancelled: true }, { ...merged, resolvedAt: later, resolution: 'undone' })).toBe(
      'done/undone',
    );
    const done = { stepFinished: true, ticket: { status: 'done', latest: true } };
    expect(brief({ cancelled: true, ticketId: 't1' }, done)).toBe('done/closed');
    expect(brief({ cancelled: true })).toBe('done/stopped');
    expect(brief({ cancelled: true, state: 'failed' }, merged)).toBe('done/stopped');
  });

  it('is done when stopped, handed off, or failed long ago', () => {
    expect(brief({ cancelled: true, state: 'failed' })).toBe('done/stopped');
    expect(brief({ handedOffTo: 'r2' })).toBe('done/handed_off');
    expect(brief({ state: 'failed' })).toBe('done/failed_earlier');
  });
});

describe('failureText', () => {
  it('names a CLI that is not installed instead of its exit code', () => {
    const exited = (exitCode: number, message?: string) => ({
      type: 'process_exited',
      payload: { exitCode, message },
    });
    expect(failureText('Aider', exited(127, 'sh: 1: aider: not found'))).toContain('Aider is not installed');
    expect(failureText('Aider', exited(1, 'bad key'))).toBe('bad key');
    expect(failureText('Aider', exited(2))).toBe('Aider stopped with exit code 2.');
    expect(failureText('Aider', { type: 'unknown_event' })).toBeNull();
  });
});

describe('failureCause', () => {
  const exited = (message: string, exitCode = 1) => ({
    type: 'process_exited',
    payload: { exitCode, message },
  });
  it.each([
    ['Please run /login · API Error: 401 authentication_error', 'sign_in'],
    ['Error: No authentication information found.', 'sign_in'],
    ['OAuth token has expired', 'sign_in'],
    ['Invalid API key · Fix external API key', 'sign_in'],
    ['Credit balance is too low', 'no_usage_left'],
    ['You exceeded your current quota: insufficient_quota', 'no_usage_left'],
    ['There is an issue with the selected model (claude-x). It may not exist', 'model_gone'],
    ['The model `gpt-9` does not exist or you do not have access to it', 'model_gone'],
    ['error: the login page test failed', null],
    ['bad key', null],
    ['TypeError: cannot read properties of the data model', null],
  ])('%s', (message, cause) => expect(failureCause(exited(message), false)).toBe(cause));

  it("reads exit codes, turn errors and core's own refusals", () => {
    expect(failureCause(exited('', 41), false)).toBe('sign_in');
    expect(failureCause(exited('', 127), false)).toBe('not_installed');
    expect(failureCause({ type: 'StopFailure', payload: { error: 'authentication_failed' } }, false)).toBe(
      'sign_in',
    );
    expect(failureCause({ type: 'agent_not_signed_in' }, false)).toBe('sign_in');
    expect(failureCause({ type: 'local_model_refused' }, true)).toBe('model_server');
    expect(failureCause({ type: 'session_lost' }, false)).toBeNull();
  });

  it('sends every such problem of an own model server to that server', () => {
    for (const text of ['connect ECONNREFUSED 10.0.0.2:8080', 'model not found', 'Invalid API key'])
      expect(failureCause(exited(text), true)).toBe('model_server');
  });
});

describe('the status of stored runs', () => {
  let t: TestApp;
  beforeEach(async () => {
    t = await createTestApp();
    t.db
      .insert(projects)
      .values({ id: 'p1', name: 'P', slug: 'p', path: '/tmp/p', createdAt: new Date() })
      .run();
  });
  afterEach(() => t.close());

  const add = (id: string, over: Partial<typeof runs.$inferInsert> = {}) =>
    t.db
      .insert(runs)
      .values({
        id,
        projectId: 'p1',
        agent: 'claude',
        state: 'done',
        prompt: 'x',
        worktreePath: `/tmp/${id}`,
        hookTokenHash: id,
        stateChangedAt: new Date(),
        createdAt: new Date(),
        ...over,
      } as typeof runs.$inferInsert)
      .run();

  it('marks seen and dismissed on the server, and publishes the change', () => {
    add('r1');
    const seen: string[] = [];
    t.runs.on('run', (run: Run) => seen.push(run.id));
    expect(t.runs.getRun('r1').status).toMatchObject({ kind: 'ready', seen: false });
    expect(t.runs.markSeen('r1').status).toMatchObject({ kind: 'ready', seen: true });
    t.runs.markSeen('r1');
    expect(seen).toEqual(['r1']);
    expect(t.runs.dismiss('r1').status).toMatchObject({ kind: 'done', reason: 'dismissed' });
    add('r2', { state: 'working' });
    expect(() => t.runs.dismiss('r2')).toThrow('only a finished or failed run');
  });

  it('checks that are due keep a run from being ready', () => {
    add('r1');
    setSetting(t.db, PENDING_PIPELINES_KEY, { r1: { finalizing: false } });
    expect(t.runs.getRun('r1').status).toMatchObject({ kind: 'working', reason: 'checks' });
  });

  it('a queued run waits for the window that covers its lane, not for another agent’s', () => {
    const resumeAt = new Date(Date.now() + 3_600_000);
    add('r1', { state: 'queued' });
    add('r2', { state: 'queued', agent: 'codex' });
    t.db
      .insert(quotaWindows)
      .values({
        id: 'w1',
        agent: 'claude',
        pool: '*',
        credential: 'login',
        exhaustedAt: new Date(),
        source: 'hook',
        resumeAt,
      } as typeof quotaWindows.$inferInsert)
      .run();
    expect(t.runs.getRun('r1').status).toMatchObject({
      reason: 'usage_limit',
      until: resumeAt.toISOString(),
    });
    expect(t.runs.getRun('r2').status).toMatchObject({ reason: 'slot', until: null });
  });

  it('the upgrade announces nothing old: finished work is seen, ticketless work is closed', () => {
    t.db
      .insert(tickets)
      .values({
        id: 't1',
        projectId: 'p1',
        key: 'P-1',
        number: 1,
        position: 1,
        title: 'T',
        status: 'review',
        createdAt: new Date(),
        updatedAt: new Date(),
      } as typeof tickets.$inferInsert)
      .run();
    add('loose');
    add('ticketed', { ticketId: 't1' });
    add('busy', { state: 'working' });
    const file = readFileSync(new URL('../../drizzle/0030_run_seen_resolved.sql', import.meta.url), 'utf8');
    for (const statement of file.split('--> statement-breakpoint').filter((s) => s.includes('UPDATE')))
      t.db.run(sql.raw(statement));
    expect(t.runs.getRun('loose').status).toMatchObject({ kind: 'done', reason: 'dismissed', seen: true });
    expect(t.runs.getRun('ticketed').status).toMatchObject({ kind: 'ready', seen: true });
    expect(t.runs.getRun('busy').status).toMatchObject({ kind: 'working', seen: false });
  });
});

describe('the last lines of a session that exited', () => {
  it('starts at the error, without the wrapper repeating it', () => {
    const screen = [
      '  Claude Opus 5.5 (High)',
      '✨ Turn ERROR',
      'error: invalid model selection',
      '',
      '=== ❌ antigravity exited with code 1 ===',
      'error: invalid model selection',
    ].join('\r\n');
    expect(closingLines(screen)).toEqual(['error: invalid model selection']);
  });

  it('keeps the last six lines when none is an error', () => {
    expect(closingLines('1\n2\n3\n4\n5\n6\n7')).toEqual(['2', '3', '4', '5', '6', '7']);
  });
});
