import { type RunTimeline, type TimelineStep, type TimelineTurn, withUpdate } from '@emberline/protocol';
import { expect, it } from 'vitest';
import { timelineUpdate } from './timeline-update.js';

const step = (n: number, state: TimelineStep['state'] = 'ok'): TimelineStep => ({
  id: `s${n}`,
  kind: 'command',
  text: `make ${n}`,
  state,
  check: null,
  output: state === 'ok' ? 'x'.repeat(500) : null,
  at: null,
});
const turn = (id: string, steps: TimelineStep[], more: Partial<TimelineTurn> = {}): TimelineTurn => ({
  id,
  prompt: `Do ${id}`,
  startedAt: null,
  endedAt: null,
  steps,
  stepsOmitted: 0,
  counts: { command: steps.length },
  answer: null,
  error: null,
  files: [],
  contextTokens: null,
  point: null,
  ...more,
});
const timeline = (...turns: TimelineTurn[]): RunTimeline => ({
  source: 'log',
  logUnreadable: null,
  turns,
  turnsOmitted: 0,
  branch: 'conversation',
});

it('sends only what is new, and the page puts it where it belongs', () => {
  const first = turn('1', [step(1)], { endedAt: 'x', answer: 'Done' });
  const states: [RunTimeline, string][] = [
    [timeline(first, turn('2', [step(1), step(2, 'running')])), 'whole'],
    [timeline(first, turn('2', [step(1), step(2, 'running')])), 'same'],
    [timeline(first, turn('2', [step(1), step(2), step(3, 'running')])), 'more'],
    // Several steps at once, of which the later one ends first.
    [timeline(first, turn('2', [step(1), step(2), step(3, 'running'), step(4)])), 'more'],
    [timeline(first, turn('2', [step(1), step(2), step(3), step(4)], { answer: 'Good' })), 'more'],
    // The oldest step is left out now.
    [timeline(first, turn('2', [step(2), step(3), step(4), step(5)], { stepsOmitted: 1 })), 'more'],
    // Stopped, and going on: that step runs again.
    [timeline(first, turn('2', [step(4), step(5), step(6, 'stopped')], { stepsOmitted: 3 })), 'more'],
    [timeline(first, turn('2', [step(4), step(5), step(6, 'running')], { stepsOmitted: 3 })), 'more'],
    [timeline(first, turn('2', [step(2)], { endedAt: 'y' }), turn('3', [])), 'whole'],
    [timeline(first, turn('2', [step(2)], { endedAt: 'y' }), turn('3', [step(1)])), 'whole'],
    [timeline(), 'whole'],
  ];
  let known: Parameters<typeof withUpdate>[0];
  for (const [now, kind] of states) {
    const update = timelineUpdate(now, known?.version ?? '');
    expect(update.kind).toBe(kind);
    const next = withUpdate(known, update);
    expect(next.timeline).toEqual(now);
    if (kind === 'same') expect(next).toBe(known);
    known = next;
  }
});

it('answers one step of a long turn with little', () => {
  const steps = Array.from({ length: 150 }, (_, i) => step(i));
  const { version } = timelineUpdate(timeline(turn('1', steps)), '');
  const update = timelineUpdate(timeline(turn('1', [...steps, step(150)])), version);
  expect(JSON.stringify(update).length).toBeLessThan(1_500);
});

it('sends all of it for a version it does not understand', () => {
  for (const have of ['', 'x', 'a.b.c.d', '....'])
    expect(timelineUpdate(timeline(turn('1', [step(1)])), have).kind).toBe('whole');
});
