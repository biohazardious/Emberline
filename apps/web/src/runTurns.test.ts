import type { TimelineStep, TimelineTurn } from '@emberline/protocol';
import { describe, expect, it } from 'vitest';
import { duration, turnChecks, turnLine, unreadableText } from './runTurns';

const turn = (patch: Partial<TimelineTurn> = {}): TimelineTurn => ({
  id: '1',
  prompt: 'Do it',
  startedAt: '2026-12-01T10:00:00.000Z',
  endedAt: null,
  steps: [],
  stepsOmitted: 0,
  counts: {},
  answer: null,
  error: null,
  files: [],
  ...patch,
});
const check = (id: string, state: TimelineStep['state'], kind: TimelineStep['check'] = 'test') =>
  ({ id, kind: 'command', text: 'pnpm test', state, check: kind, output: null, at: null }) as TimelineStep;

describe('turnLine', () => {
  const now = Date.parse('2026-12-01T10:03:00.000Z');
  it('says how long and what it did, singular and plural', () => {
    expect(turnLine(turn({ counts: { read: 12, command: 4, edit: 1 } }), true, now)).toBe(
      'Working for 3m, read 12 files, made 1 edit, ran 4 commands',
    );
  });
  it('a finished turn stops counting', () => {
    expect(turnLine(turn({ endedAt: '2026-12-01T10:00:40.000Z' }), false, now)).toBe('Worked for 40s');
  });
  it('makes up no time for one that never ended or never said when it began', () => {
    expect(turnLine(turn(), false, now)).toBe('Worked');
    expect(turnLine(turn({ startedAt: null }), true, now)).toBe('Working');
  });
  it('counts long turns in hours', () => {
    expect(duration(3_900_000)).toBe('1h 5m');
    expect(duration(-5)).toBe('0s');
  });
});

describe('turnChecks', () => {
  it('keeps how each kind ended: a failure that was fixed is no longer news', () => {
    const steps = [
      check('a', 'failed'),
      check('b', 'failed', 'build'),
      check('c', 'ok'),
      check('d', 'running'),
    ];
    expect(turnChecks(turn({ steps })).map((c) => c.text)).toEqual(['Tests passed', 'Build failed']);
  });
});

it('names the agent and where the rest is when a log cannot be read', () => {
  expect(unreadableText('Claude Code', 'too_large', true)).toBe(
    "The full activity of Claude Code can't be shown: its session log is too large. The terminal has everything.",
  );
  // The terminal of an old run is closed, and its page sends people to Activity.
  expect(unreadableText('Claude Code', 'missing', false)).toBe(
    "The full activity of Claude Code can't be shown: its session log is not there. Its last answer and its last terminal screen are what is left.",
  );
});
