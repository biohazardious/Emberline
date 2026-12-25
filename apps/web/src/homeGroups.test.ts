import { describe, expect, it } from 'vitest';
import { askLabel, byDay, canResumeNow, canStartWork, homeGroups, needsYouRuns } from './homeGroups';
import { testRun } from './testRun';

const at = (hour: number) => `2026-12-01T${String(hour).padStart(2, '0')}:00:00.000Z`;
const ids = (kind: string, runs: Parameters<typeof homeGroups>[0], project?: string) =>
  homeGroups(runs, project)
    .find((g) => g.kind === kind)
    ?.runs.map((r) => r.id);

describe('homeGroups', () => {
  it('puts what needs you first and leaves out groups without runs', () => {
    const runs = [
      testRun('d', { status: { kind: 'done', reason: 'merged' } }),
      testRun('w'),
      testRun('n', { status: { kind: 'needs_you', reason: 'question' } }),
      testRun('r', { status: { kind: 'ready', reason: 'finished' } }),
    ];
    expect(homeGroups(runs).map((g) => g.kind)).toEqual(['needs_you', 'ready', 'working', 'done']);
  });

  it('lists the oldest question first and the newest result first', () => {
    const ask = (id: string, hour: number) =>
      testRun(id, { status: { kind: 'needs_you', reason: 'question', since: at(hour) } });
    const done = (id: string, hour: number) =>
      testRun(id, { status: { kind: 'done', reason: 'merged', since: at(hour) } });
    const runs = [ask('new', 9), ask('old', 3), done('early', 4), done('late', 8)];
    expect(ids('needs_you', runs)).toEqual(['old', 'new']);
    expect(ids('done', runs)).toEqual(['late', 'early']);
  });

  it('puts what holds up the most tasks before older ones', () => {
    const review = (id: string, hour: number, holdsUp?: number) =>
      testRun(id, {
        status: { kind: 'ready', reason: 'finished', since: at(hour) },
        ...(holdsUp ? { holdsUp } : {}),
      });
    expect(ids('ready', [review('old', 1), review('one', 5, 1), review('three', 9, 3)])).toEqual([
      'three',
      'one',
      'old',
    ]);
  });

  it('keeps an automatic merge on top of Done until someone has seen it', () => {
    const auto = (id: string, seen: boolean) =>
      testRun(id, { status: { kind: 'done', reason: 'merged_automatically', since: at(1), seen } });
    const later = testRun('later', { status: { kind: 'done', reason: 'merged', since: at(9) } });
    expect(ids('done', [later, auto('auto', false)])).toEqual(['auto', 'later']);
    expect(ids('done', [later, auto('auto', true)])).toEqual(['later', 'auto']);
  });

  it('shows one project when asked, and no run that another one replaced', () => {
    const runs = [
      testRun('a'),
      testRun('b', { projectId: 'p2' }),
      testRun('c', { status: { kind: 'done', reason: 'handed_off' } }),
      testRun('d', { status: { kind: 'done', reason: 'superseded' } }),
    ];
    expect(homeGroups(runs, 'p2').flatMap((g) => g.runs.map((r) => r.id))).toEqual(['b']);
    expect(ids('done', runs)).toBeUndefined();
  });
});

describe('byDay', () => {
  it('names today and yesterday, and lists the newest day first', () => {
    // Local times, so that the days are the same in every time zone.
    const now = new Date(2026, 11, 22, 12).getTime();
    const done = (id: string, day: number) =>
      testRun(id, {
        status: { kind: 'done', reason: 'merged', since: new Date(2026, 11, day, 9).toISOString() },
      });
    const days = byDay([done('unseen', 21), done('a', 22), done('b', 21), done('c', 3)], now);
    expect(days.map((d) => d.runs.map((r) => r.id))).toEqual([['a'], ['unseen', 'b'], ['c']]);
    expect(days.slice(0, 2).map((d) => d.day)).toEqual(['Today', 'Yesterday']);
    expect(days[2]!.day).toContain('3');
  });
});

describe('what a row offers', () => {
  it('counts what needs you in every project', () => {
    const ask = (id: string, projectId: string) =>
      testRun(id, { projectId, status: { kind: 'needs_you', reason: 'held' } });
    expect(needsYouRuns([ask('a', 'p1'), ask('b', 'p2'), testRun('c')])).toHaveLength(2);
  });

  it('says Answer for a question and Fix for anything that went wrong', () => {
    const needs = (reason: 'question' | 'failed' | 'held' | 'token_limit') =>
      askLabel(testRun('a', { status: { kind: 'needs_you', reason } }));
    expect([needs('question'), needs('failed'), needs('held')]).toEqual(['Answer', 'Fix', 'Fix']);
    expect(needs('token_limit')).toBe('Decide');
  });

  it('says Fix, not Answer, for an agent that could not work', () => {
    const status = { kind: 'needs_you', reason: 'question', cause: 'sign_in' } as const;
    expect(askLabel(testRun('a', { status }))).toBe('Fix');
  });

  it('says Decide for a check of the app that found no problem to fix', () => {
    const held = (detail: string) =>
      askLabel(testRun('a', { status: { kind: 'needs_you', reason: 'held', detail } }));
    expect(['The app was not tested', 'The check changed files', 'Problems found'].map(held)).toEqual([
      'Decide',
      'Decide',
      'Fix',
    ]);
  });

  it('lets only a wait for a provider be cut short', () => {
    const waits = (reason: 'usage_limit' | 'retry' | 'dependency' | 'slot') =>
      canResumeNow(testRun('a', { status: { kind: 'waiting', reason } }));
    expect([waits('usage_limit'), waits('retry'), waits('dependency'), waits('slot')]).toEqual([
      true,
      true,
      false,
      false,
    ]);
  });
});

it('offers to start the work only for a finished plan that can go on', () => {
  const plan = (over: object) =>
    canStartWork(testRun('a', { permissionMode: 'plan', state: 'done', cancelled: false, ...over }));
  expect(plan({ endedAt: null })).toBe(true);
  expect(plan({ endedAt: '2026-12-25T10:00:00Z', resumable: true })).toBe(true);
  expect(plan({ endedAt: '2026-12-25T10:00:00Z', resumable: false })).toBe(false);
  expect(plan({ endedAt: null, state: 'working' })).toBe(false);
  expect(plan({ endedAt: null, handedOffTo: 'b' })).toBe(false);
  expect(plan({ endedAt: null, permissionMode: 'auto' })).toBe(false);
});
