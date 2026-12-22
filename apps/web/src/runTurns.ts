/** What Activity says about a turn: the live line, its checks and its files. */
import type { TimelineStep, TimelineTurn } from '@emberline/protocol';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** In the order they are said. A note is the agent's own words, not something it did. */
const DID: [kind: TimelineStep['kind'], say: (n: number) => string][] = [
  ['read', (n) => `read ${plural(n, 'file')}`],
  ['search', (n) => `searched ${n === 1 ? 'once' : `${n} times`}`],
  ['web', (n) => `looked up ${plural(n, 'page')}`],
  ['edit', (n) => `made ${plural(n, 'edit')}`],
  ['command', (n) => `ran ${plural(n, 'command')}`],
  ['agent', (n) => `started ${plural(n, 'agent')}`],
  ['tool', (n) => `used ${plural(n, 'other tool')}`],
];

export function duration(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

/** "Working for 3m, read 12 files, ran 4 commands". */
export function turnLine(turn: TimelineTurn, active: boolean, now: number): string {
  const end = turn.endedAt ? Date.parse(turn.endedAt) : active ? now : null;
  const took = turn.startedAt && end !== null ? ` for ${duration(end - Date.parse(turn.startedAt))}` : '';
  const did = DID.flatMap(([kind, say]) => (turn.counts[kind] ? [say(turn.counts[kind])] : []));
  return [`${active ? 'Working' : 'Worked'}${took}`, ...did].join(', ');
}

const STEP_WORDS: Record<TimelineStep['kind'], string> = {
  read: 'Read',
  edit: 'Edit',
  command: 'Run',
  search: 'Search',
  web: 'Look up',
  agent: 'Agent',
  tool: 'Use',
  note: '',
};
export const stepWord = (step: TimelineStep): string => STEP_WORDS[step.kind];

const CHECK_NAMES = { test: 'Tests', build: 'Build', lint: 'Lint' } as const;

export interface TurnCheck {
  step: TimelineStep;
  text: string;
  failed: boolean;
}

/** How each kind of check ended in this turn: a failure that was fixed later is no longer news. */
export function turnChecks(turn: TimelineTurn): TurnCheck[] {
  const last = new Map<string, TimelineStep>();
  for (const step of turn.steps)
    if (step.check && (step.state === 'ok' || step.state === 'failed')) last.set(step.check, step);
  return [...last.values()].map((step) => {
    const failed = step.state === 'failed';
    return { step, failed, text: `${CHECK_NAMES[step.check!]} ${failed ? 'failed' : 'passed'}` };
  });
}

const PROBLEMS = {
  missing: 'its session log is not there',
  too_large: 'its session log is too large',
  failed: 'its session log is not in a form Emberline knows',
} as const;

export const unreadableText = (agent: string, problem: keyof typeof PROBLEMS, hasTerminal: boolean): string =>
  `The full activity of ${agent} can't be shown: ${PROBLEMS[problem]}. ${
    hasTerminal
      ? 'The terminal has everything.'
      : 'Its last answer and its last terminal screen are what is left.'
  }`;
