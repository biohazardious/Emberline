import type { Run } from '@emberline/protocol';
import { describe, expect, it } from 'vitest';
import { holdLabel, inboxHeading, ticketEventRecomputesAttention } from './attention';

const run = (id: string, overrides: Partial<Run> = {}): Run =>
  ({ id, projectId: 'p', ticketId: null, title: null, ...overrides }) as Run;

describe('holdLabel', () => {
  it('maps known keys and leaves other text alone, including prototype names', () => {
    expect(holdLabel('constructor')).toBe('constructor');
    expect(holdLabel('toString')).toBe('toString');
    expect(holdLabel('some agent text')).toBe('some agent text');
  });
});

describe('inboxHeading', () => {
  it('names the ticket by key and current title, else the run title', () => {
    const ticketRun = run('a', { ticketId: 't1', title: 'EMB-4 Old name' });
    expect(inboxHeading(ticketRun, new Map([['t1', { key: 'EMB-4', title: 'New name' }]]))).toEqual({
      key: 'EMB-4',
      title: 'New name',
    });
    // Tickets not loaded (yet): the run title, which starts with the key.
    expect(inboxHeading(ticketRun, new Map())).toEqual({ key: null, title: 'EMB-4 Old name' });
    expect(inboxHeading(run('b'), new Map())).toEqual({ key: null, title: 'Untitled run' });
  });
});

describe('ticketEventRecomputesAttention', () => {
  const ticket = (status: string) => ({ id: 't1', status }) as never;
  it('asks for fresh runs when a ticket changes column, is new, or its project is not cached; not for other edits', () => {
    expect(ticketEventRecomputesAttention([ticket('review')], ticket('done'))).toBe(true);
    expect(ticketEventRecomputesAttention([ticket('review')], ticket('in_progress'))).toBe(true);
    expect(ticketEventRecomputesAttention([], ticket('review'))).toBe(true);
    expect(ticketEventRecomputesAttention(undefined, ticket('review'))).toBe(true);
    expect(ticketEventRecomputesAttention([ticket('review')], ticket('review'))).toBe(false);
  });
});
