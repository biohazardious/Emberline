/**
 * Finds agents that no longer get anywhere: one that waits for a program that never ends by itself
 * (`dotnet run`, a dev server), one that hangs, and one that repeats the same steps. Only time that was
 * watched counts, and a run whose programs work, such as a long build, is left alone.
 */
import { isLocalModel, type RunTimeline, type SessionInfo } from '@emberline/protocol';
import { createHash } from 'node:crypto';
import { stripVTControlCharacters } from 'node:util';
import { BACKGROUND_STEP } from '@emberline/adapter-opencode';
import type { runs } from '../db/schema.js';
import { STALL_WATCHDOG_MS } from './lifecycle.js';
import {
  listRunProcesses,
  programsLeftOpen,
  type RunProcess,
  waitsForDocker,
  workedBetween,
} from './processes.js';
import { runModel } from './route.js';

type RunRow = typeof runs.$inferSelect;
type Turn = Pick<RunTimeline['turns'][number], 'steps' | 'answer' | 'endedAt'>;
type Step = Turn['steps'][number];

/** How often a working run is looked at. */
export const LOOK_EVERY_MS = 60_000;
/** The most one look may add to the quiet time: the server may have slept in between. */
const LOOK_COUNTS_MS = 90_000;
const SCREEN_LINES = 50;

/** The agent gave its answer and only waits for a program in the background. */
export const LEFT_OPEN_AFTER_ANSWER_MS = 2 * 60_000;
/** The agent's command runs a program that serves and does nothing. */
export const LEFT_OPEN_IN_COMMAND_MS = 5 * 60_000;
/** A Docker command: a build or a download in the engine looks like nothing from here. */
export const DOCKER_QUIET_MS = 60 * 60_000;
/** A model on the person's own hardware may write a long answer very slowly, and shows it only at the end. */
export const LOCAL_MODEL_QUIET_MS = 60 * 60_000;
/** Programs work but nothing else moves for this long: a person is asked, nothing is ended. */
export const BUSY_QUIET_MS = 2 * 60 * 60_000;

export type StuckFinding =
  | { kind: 'program'; programs: RunProcess[] }
  /** `hangs`: nothing moves. `repeats`: the same steps again and again. */
  | { kind: 'hangs' | 'repeats' }
  | { kind: 'unclear' };

interface Watch {
  screen: string;
  /** Watched time without a new screen or hook, and the same without programs at work. */
  quietMs: number;
  idleMs: number;
  lookedAt: number;
  processes: RunProcess[] | null;
}

/** agy's wrapper prints how long a step takes, also when nothing happens. */
const TICKING = /^.*Reasoning \/ executing step\.\.\..*$/gm;

const screenHash = (data: string) =>
  createHash('sha256')
    .update(stripVTControlCharacters(data).replace(TICKING, '').replace(/\s+/g, ' '))
    .digest('hex');

/** The longest pattern of steps looked for. */
const MAX_PERIOD = 4;
const REPEATS_LINES = 20;

/** How often a step may follow itself with the same outcome before it is a loop; more where less is known. */
function repeatsAllowed(step: Step): number {
  if (step.kind === 'note' || step.state === 'failed') return 12;
  // Asking again and again whether something is ready is a way to wait.
  if (step.kind === 'command' && step.output !== null)
    return /\b(?:sleep|wait|until)\b/.test(step.text) ? 40 : 12;
  return step.kind === 'tool' ? 20 : 40;
}

/** Whether `keys` end with one pattern that repeats at least `times(pattern)` times. */
function endsInLoop(keys: readonly string[], times: (from: number) => number): boolean {
  for (let period = 1; period <= MAX_PERIOD; period++) {
    let same = 0;
    while (
      same < keys.length - period &&
      keys[keys.length - 1 - same] === keys[keys.length - 1 - same - period]
    )
      same++;
    if (Math.floor(same / period) + 1 >= times(keys.length - period)) return true;
  }
  return false;
}

/** Whether the turn's end is the same steps, with the same outcome, or the same words again and again. */
export function repeatsItself(turn: Turn | undefined): boolean {
  if (!turn) return false;
  const steps = turn.steps.filter((step) => step.state !== 'running');
  const keys = steps.map((s) => [s.kind, s.state, s.text, s.output ?? ''].join('\0'));
  if (endsInLoop(keys, (from) => Math.max(...steps.slice(Math.max(0, from)).map(repeatsAllowed), 12)))
    return true;
  const lines = (turn.answer ?? '').split('\n').filter((line) => line.trim());
  return endsInLoop(lines, () => REPEATS_LINES);
}

export interface StuckWatchOptions {
  screen: (sessionId: string, lines: number) => Promise<string>;
  timeline: (runId: string) => Promise<Pick<RunTimeline, 'turns'>>;
  processes?: typeof listRunProcesses;
}

export class StuckWatch {
  private readonly watches = new Map<string, Watch>();

  constructor(private readonly options: StuckWatchOptions) {}

  /** The agent did something, or the run left its session: its quiet time starts over. */
  forget(runId: string): void {
    this.watches.delete(runId);
  }

  keepOnly(runIds: ReadonlySet<string>): void {
    for (const id of this.watches.keys()) if (!runIds.has(id)) this.watches.delete(id);
  }

  /** Looks at a run at work, at most once a minute. Null while nothing is wrong. */
  async look(row: RunRow, session: SessionInfo, now: number): Promise<StuckFinding | null> {
    const last = this.watches.get(row.id);
    if (last && Math.abs(now - last.lookedAt) < LOOK_EVERY_MS) return null;
    const watch: Watch = last ?? { screen: '', quietMs: 0, idleMs: 0, lookedAt: now, processes: null };
    if (!last) this.watches.set(row.id, watch);
    const passed = Math.max(0, now - watch.lookedAt);
    watch.lookedAt = now;

    const [screen, turns, processes] = await Promise.all([
      this.options.screen(session.id, SCREEN_LINES).then(screenHash),
      this.options.timeline(row.id).then(
        (timeline) => timeline.turns,
        () => [],
      ),
      (this.options.processes ?? listRunProcesses)(session, row.id).catch(() => null),
    ]);
    // A hook that arrived meanwhile started a new watch.
    if (this.watches.get(row.id) !== watch) return null;

    const turn = turns.at(-1);
    if (repeatsItself(turn)) return { kind: 'repeats' };

    const before = watch.processes;
    watch.processes = processes;
    if (screen !== watch.screen) {
      Object.assign(watch, { screen, quietMs: 0, idleMs: 0 });
      return null;
    }
    const counted = Math.min(passed, LOOK_COUNTS_MS);
    watch.quietMs += counted;
    // Without both lists nobody knows whether its programs worked: that time does not count as idle.
    const measured = before !== null && processes !== null;
    if (measured)
      watch.idleMs = workedBetween(before, processes, passed / 1000, session.pid)
        ? 0
        : watch.idleMs + counted;
    if (watch.quietMs >= BUSY_QUIET_MS) return { kind: 'unclear' };
    if (!measured) return null;

    const step = turn?.steps.findLast((s) => s.state === 'running');
    const programs = programsLeftOpen(processes, session.pid);
    // What the engine does for a `docker compose up` cannot be seen: it gets longer.
    const inDocker = waitsForDocker(processes);
    const unseen = isLocalModel(runModel(row)) && !step ? LOCAL_MODEL_QUIET_MS : STALL_WATCHDOG_MS;
    const leftOpenAfter = inDocker
      ? STALL_WATCHDOG_MS
      : step?.id.startsWith(BACKGROUND_STEP)
        ? LEFT_OPEN_AFTER_ANSWER_MS
        : step?.kind === 'command'
          ? LEFT_OPEN_IN_COMMAND_MS
          : unseen;
    if (programs.length > 0 && watch.idleMs >= leftOpenAfter) return { kind: 'program', programs };
    return watch.idleMs >= (inDocker ? DOCKER_QUIET_MS : unseen) ? { kind: 'hangs' } : null;
  }
}
