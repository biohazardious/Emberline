/** What Activity says about a turn: the live line, its checks and its files. */
import type { TimelineStep, TimelineTurn } from '@emberline/protocol';
import { t } from './i18n';

/** In the order they are said. A note is the agent's own words, not something it did. */
const DID: [kind: TimelineStep['kind'], say: (n: number) => string][] = [
  ['read', (n) => (n === 1 ? t('read {n} file', { n }) : t('read {n} files', { n }))],
  ['search', (n) => (n === 1 ? t('searched once') : t('searched {n} times', { n }))],
  ['web', (n) => (n === 1 ? t('looked up {n} page', { n }) : t('looked up {n} pages', { n }))],
  ['browser', (n) => (n === 1 ? t('took {n} browser step', { n }) : t('took {n} browser steps', { n }))],
  ['edit', (n) => (n === 1 ? t('made {n} edit', { n }) : t('made {n} edits', { n }))],
  ['command', (n) => (n === 1 ? t('ran {n} command', { n }) : t('ran {n} commands', { n }))],
  ['agent', (n) => (n === 1 ? t('started {n} agent', { n }) : t('started {n} agents', { n }))],
  ['tool', (n) => (n === 1 ? t('used {n} other tool', { n }) : t('used {n} other tools', { n }))],
];

export function duration(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return t('{n}s', { n: seconds });
  const minutes = Math.floor(seconds / 60);
  return minutes < 60
    ? t('{n}m', { n: minutes })
    : t('{h}h {m}m', { h: Math.floor(minutes / 60), m: minutes % 60 });
}

/** "Working for 3m, read 12 files, ran 4 commands". */
export function turnLine(turn: TimelineTurn, active: boolean, now: number): string {
  const end = turn.endedAt ? Date.parse(turn.endedAt) : active ? now : null;
  const took =
    turn.startedAt && end !== null
      ? t(' for {duration}', { duration: duration(end - Date.parse(turn.startedAt)) })
      : '';
  const did = DID.flatMap(([kind, say]) => (turn.counts[kind] ? [say(turn.counts[kind])] : []));
  return [active ? t('Working{took}', { took }) : t('Worked{took}', { took }), ...did].join(', ');
}

const STEP_WORDS: Record<TimelineStep['kind'], string> = {
  read: t('Read'),
  edit: t('Edit'),
  command: t('Run'),
  search: t('Search'),
  web: t('Look up'),
  browser: t('Browser'),
  agent: t('Agent'),
  tool: t('Use'),
  note: '',
};
export const stepWord = (step: TimelineStep): string => STEP_WORDS[step.kind];

const LIVE_STEPS = 4;
/** Models think for a while between steps; longer than this is worth a word. */
const QUIET_MS = 30_000;

/** The latest steps of a turn at work, and how long nothing new began (null: not worth telling). */
export function liveSteps(
  turn: TimelineTurn,
  now: number,
): { steps: TimelineStep[]; quietFor: number | null } {
  const steps = turn.steps.filter((s) => s.kind !== 'note').slice(-LIVE_STEPS);
  const last = steps.at(-1);
  const quiet = last?.at && last.state !== 'running' ? now - Date.parse(last.at) : 0;
  return { steps, quietFor: quiet >= QUIET_MS ? quiet : null };
}

/** The steps that failed, by the message they belong to; messages without one are left out. */
export const failedSteps = (
  turns: readonly TimelineTurn[],
): { turn: TimelineTurn; steps: TimelineStep[] }[] =>
  turns
    .map((turn) => ({ turn, steps: turn.steps.filter((s) => s.state === 'failed') }))
    .filter(({ steps }) => steps.length > 0);

/** The commands the agent ran itself. Emberline runs the project's checks after it, and those may fail. */
const CHECK_TEXTS = {
  test: { ok: t('Tests passed for the agent'), failed: t('Tests failed') },
  build: { ok: t('Build passed for the agent'), failed: t('Build failed') },
  lint: { ok: t('Lint passed for the agent'), failed: t('Lint failed') },
} as const;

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
    return { step, failed, text: CHECK_TEXTS[step.check!][failed ? 'failed' : 'ok'] };
  });
}

const PROBLEMS = {
  missing: t('its session log is not there'),
  too_large: t('its session log is too large'),
  failed: t('its session log is not in a form Emberline knows'),
} as const;

export const unreadableText = (
  agent: string,
  problem: keyof typeof PROBLEMS,
  hasTerminal: boolean,
): string =>
  hasTerminal
    ? t("The full activity of {agent} can't be shown: {PROBLEMS}. The terminal has everything.", {
        agent,
        PROBLEMS: PROBLEMS[problem],
      })
    : t(
        "The full activity of {agent} can't be shown: {PROBLEMS}. Its last answer and its last terminal screen are what is left.",
        { agent, PROBLEMS: PROBLEMS[problem] },
      );
