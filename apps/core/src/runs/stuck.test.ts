import type { SessionInfo } from '@emberline/protocol';
import { describe, expect, it } from 'vitest';
import type { runs } from '../db/schema.js';
import type { RunProcess } from './processes.js';
import { repeatsItself, StuckWatch } from './stuck.js';

type Turn = NonNullable<Parameters<typeof repeatsItself>[0]>;
type Step = Turn['steps'][number];
const MINUTE = 60_000;

const step = (more: Partial<Step> = {}): Step => ({
  id: 's',
  kind: 'command',
  text: 'npm test',
  state: 'ok',
  check: null,
  output: 'passed',
  at: null,
  ...more,
});
const turn = (steps: Step[], answer: string | null = null): Turn => ({ steps, answer, endedAt: null });
const times = (n: number, make: (i: number) => Step) => Array.from({ length: n }, (_, i) => make(i));

describe('an agent that repeats itself', () => {
  it('did the same with the same outcome again and again, also in turns', () => {
    expect(repeatsItself(turn(times(34, () => step())))).toBe(true);
    expect(repeatsItself(turn(times(30, (i) => step({ text: i % 2 ? 'npm test' : 'git status' }))))).toBe(
      true,
    );
    expect(repeatsItself(turn([], Array(34).fill('passed').join('\n\n')))).toBe(true);
  });

  it('is not one that tries again after a change, gets other results, waits, or reads a long file', () => {
    expect(repeatsItself(undefined)).toBe(false);
    expect(repeatsItself(turn(times(8, () => step())))).toBe(false);
    expect(repeatsItself(turn(times(40, (i) => step({ output: `${i} failed` }))))).toBe(false);
    const edits = times(20, (i) => (i % 2 ? step() : step({ kind: 'edit', text: 'a.ts', output: null })));
    expect(repeatsItself(turn(edits))).toBe(false);
    expect(repeatsItself(turn(times(30, () => step({ text: 'sleep 30; curl :80' }))))).toBe(false);
    expect(repeatsItself(turn(times(30, () => step({ kind: 'read', text: 'big.log', output: null }))))).toBe(
      false,
    );
  });
});

const program = (more: Partial<RunProcess> = {}): RunProcess => ({
  pid: 20,
  ppid: 10,
  start: 1,
  cpu: 0,
  io: 0,
  listens: true,
  args: ['dotnet', 'run'],
  ...more,
});

/** Looks once a minute until something is found; tells after how many minutes. */
async function watch(o: {
  steps?: Step[];
  processes?: (minute: number) => RunProcess[];
  /** The list of processes cannot be read. */
  blind?: boolean;
  screen?: (minute: number) => string;
  model?: string;
  every?: number;
  max?: number;
}) {
  let minute = 0;
  const stuck = new StuckWatch({
    screen: async () => o.screen?.(minute) ?? 'still',
    timeline: async () => ({ turns: [turn(o.steps ?? [])] }) as never,
    processes: async () => {
      if (o.blind) throw new Error('the runner did not answer');
      return [
        program({ pid: 10, ppid: 1, listens: false, args: ['claude'] }),
        ...(o.processes?.(minute) ?? []),
      ];
    },
  });
  const row = { id: 'r', agent: 'claude', model: o.model ?? 'opus', routes: [], routeIndex: 0 };
  for (; minute <= (o.max ?? 200); minute += o.every ?? 1) {
    const found = await stuck.look(
      row as unknown as typeof runs.$inferSelect,
      { id: 't', pid: 10 } as SessionInfo,
      minute * MINUTE,
    );
    if (found) return { kind: found.kind, minute };
  }
  return null;
}
const running = (more: Partial<Step> = {}) => [step({ state: 'running', output: null, ...more })];

describe('the watch over a run', () => {
  it('ends a server soon after the answer, and later within a command', async () => {
    const processes = () => [program()];
    expect(await watch({ steps: running({ id: 'background:1' }), processes })).toEqual({
      kind: 'program',
      minute: 2,
    });
    expect(await watch({ steps: running(), processes })).toEqual({ kind: 'program', minute: 5 });
    // The agent may be thinking, with its server beside it.
    expect(await watch({ processes })).toEqual({ kind: 'program', minute: 20 });
  });

  it('leaves work alone however long it is silent, and asks a person after two hours', async () => {
    const processes = (minute: number) => [program({ listens: false, args: ['make'], cpu: minute * 30 })];
    expect(await watch({ steps: running(), processes, max: 119 })).toBeNull();
    expect(await watch({ steps: running(), processes })).toEqual({ kind: 'unclear', minute: 120 });
    const server = (minute: number) => [program(), program({ pid: 21, listens: false, cpu: minute * 30 })];
    expect(await watch({ steps: running({ id: 'background:1' }), processes: server, max: 119 })).toBeNull();
  });

  it('gives a Docker command and a slow local model an hour', async () => {
    const processes = () => [program({ listens: false, args: ['docker', 'build', '.'] })];
    expect(await watch({ steps: running(), processes })).toEqual({ kind: 'hangs', minute: 60 });
    expect(await watch({ model: 'local/x/qwen' })).toEqual({ kind: 'hangs', minute: 60 });
    expect(await watch({})).toEqual({ kind: 'hangs', minute: 20 });
  });

  it('takes no agent for a hanging one while it cannot see its programs', async () => {
    expect(await watch({ blind: true, steps: running() })).toEqual({ kind: 'unclear', minute: 120 });
  });

  it('counts only time it watched, and starts over with a new screen', async () => {
    // A server that slept eight hours between two looks.
    expect(await watch({ every: 480, max: 480 * 5 })).toBeNull();
    expect(await watch({ screen: (minute) => `line ${minute}`, max: 60 })).toBeNull();
    const clock = (minute: number) =>
      'work\n' + `💭 Reasoning / executing step... (${minute}s elapsed)\n`.repeat(minute);
    expect(await watch({ screen: clock })).toEqual({ kind: 'hangs', minute: 20 });
  });
});
