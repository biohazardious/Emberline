import type { RunTimeline, RunTimelineUpdate, TimelineStep } from '@emberline/protocol';
import { createHash } from 'node:crypto';

const digest = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('base64url').slice(0, 16);

/** A step with its result does not change any more. A stopped one does when the agent goes on. */
const isFinal = (step: TimelineStep) => step.state === 'ok' || step.state === 'failed';

/** What a browser that has a timeline tells about it. All of it is in the version, so nothing is kept here. */
interface Mark {
  whole: string;
  /** All but the last turn, and how many of these there are. */
  before: string;
  turns: number;
  /** Of the last turn: its steps from the start that are final, the omitted ones counted, and the last of them. */
  steps: number;
  step: string;
}

function markOf(timeline: RunTimeline): Mark {
  const last = timeline.turns.at(-1);
  const steps = last?.steps ?? [];
  const open = steps.findIndex((step) => !isFinal(step));
  const final = open === -1 ? steps.length : open;
  return {
    whole: digest(timeline),
    before: digest([timeline.source, timeline.turnsOmitted, timeline.turns.slice(0, -1), last?.id]),
    turns: Math.max(0, timeline.turns.length - 1),
    steps: (last?.stepsOmitted ?? 0) + final,
    step: final > 0 ? digest(steps[final - 1]) : '',
  };
}

const versionOf = (mark: Mark) => [mark.whole, mark.before, mark.steps, mark.step].join('.');

/** The timeline, or only what is new in it for a browser that has the version `have`. */
export function timelineUpdate(timeline: RunTimeline, have: string | undefined): RunTimelineUpdate {
  const mark = markOf(timeline);
  const version = versionOf(mark);
  const [whole, before, stepsText, step] = have?.split('.') ?? [];
  if (whole === mark.whole) return { kind: 'same', version };
  const last = timeline.turns.at(-1);
  const steps = Number(stepsText);
  if (!last || before !== mark.before || !Number.isSafeInteger(steps))
    return { kind: 'whole', version, timeline };
  const known = steps - last.stepsOmitted;
  // The step it had last must still be there, and be the same.
  const same = known > 0 && known <= last.steps.length && digest(last.steps[known - 1]) === step;
  if (!same) return { kind: 'whole', version, timeline };
  return {
    kind: 'more',
    version,
    keepTurns: mark.turns,
    keepSteps: steps,
    timeline: { ...timeline, turns: [{ ...last, steps: last.steps.slice(known) }] },
  };
}
