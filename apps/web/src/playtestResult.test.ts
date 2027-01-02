import { describe, expect, it } from 'vitest';
import { playtestVerdict } from './components/liveBrowser/PlaytestResultNote';

const result = {
  end: 'finished' as const,
  used: 9,
  errorCount: 0,
  errors: [],
  endedAt: '2027-01-02T10:00:00Z',
};

describe('the result of a playtest', () => {
  it('passes only when it used the app and met no error', () => {
    expect(playtestVerdict(result)).toEqual({
      kind: 'ok',
      text: 'The playtest passed: it used the app 9 times and no error came up.',
    });
    expect(playtestVerdict({ ...result, used: 0 }).kind).toBe('info');
    expect(playtestVerdict({ ...result, end: 'stopped' }).kind).toBe('info');
    expect(playtestVerdict({ ...result, end: 'tab_closed' }).kind).toBe('info');
    expect(playtestVerdict({ ...result, end: 'stopped', errorCount: 2, errors: ['x'] })).toEqual({
      kind: 'error',
      text: 'The playtest found 2 errors.',
    });
  });
});
