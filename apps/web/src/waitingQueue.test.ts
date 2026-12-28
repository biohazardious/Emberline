import type { Run } from '@emberline/protocol';
import { describe, expect, it } from 'vitest';
import { testRun } from './testRun';
import { placeInQueue, waitingPath } from './waitingQueue';

const asks = (id: string): Run => testRun(id, { status: { kind: 'needs_you', reason: 'question' } });
const works = (id: string): Run => testRun(id, { status: { kind: 'working', reason: 'running' } });
const queue = { projects: null, order: ['a', 'b', 'c'] };

describe('going through what waits', () => {
  it('knows the place of a run and its neighbours', () => {
    const place = placeInQueue(queue, [asks('a'), asks('b'), asks('c')], 'b');
    expect(place).toMatchObject({ position: 2, total: 3, previous: { id: 'a' }, next: { id: 'c' } });
  });

  it('goes on from an answered run, and last to one that was passed over', () => {
    expect(placeInQueue(queue, [asks('a'), works('b'), asks('c')], 'b')).toMatchObject({
      position: null,
      total: 2,
      onward: { id: 'c' },
    });
    expect(placeInQueue(queue, [asks('a'), works('b'), works('c')], 'c')).toMatchObject({
      total: 1,
      onward: { id: 'a' },
    });
    expect(placeInQueue(queue, [works('a'), works('b'), works('c')], 'c')).toMatchObject({
      total: 0,
      onward: null,
    });
  });

  it('puts what begins to wait meanwhile at the end, and leaves other projects and runs out', () => {
    const elsewhere = { ...asks('x'), projectId: 'other' };
    const runs = [asks('d'), elsewhere, asks('a'), asks('b'), asks('c'), works('w')];
    const mine = { ...queue, projects: [runs[0]!.projectId] };
    expect(placeInQueue(mine, runs, 'c')).toMatchObject({ position: 3, total: 4, next: { id: 'd' } });
    expect(placeInQueue(mine, runs, 'x')).toBeNull();
    expect(placeInQueue(mine, runs, 'w')).toBeNull();
  });

  it('opens finished work at its changes', () => {
    const ready = testRun('r', { status: { kind: 'ready', reason: 'finished' }, worktreePath: '/w/r' });
    expect(waitingPath(ready)).toBe('/runs/r?view=changes');
    expect(waitingPath(asks('a'))).toBe('/runs/a?view=activity');
  });
});
