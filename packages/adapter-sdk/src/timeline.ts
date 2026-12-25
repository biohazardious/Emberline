/**
 * A run as a person reads it: one turn per prompt, with what the agent did and answered. An adapter
 * may read turns from its CLI's session log (`ProviderAdapter.timeline`); for the others core builds
 * simpler turns from hook events, with the same builder. Mirrored by `@emberline/protocol`'s schema.
 */

export type TimelineStepKind =
  'read' | 'edit' | 'command' | 'search' | 'web' | 'browser' | 'agent' | 'tool' | 'note';
/** `stopped`: the turn went on or ended without a result for the step. */
export type TimelineStepState = 'running' | 'ok' | 'failed' | 'stopped';
export type TimelineCheckKind = 'test' | 'build' | 'lint';

export interface TimelineStep {
  id: string;
  kind: TimelineStepKind;
  /** The file, command, query or tool name; for a note, the agent's words between two steps. */
  text: string;
  state: TimelineStepState;
  /** A command that tests, builds or lints. */
  check: TimelineCheckKind | null;
  /** The end of what the step returned; kept for commands and for failures. */
  output: string | null;
  at: string | null;
}

export interface TimelineTurn {
  id: string;
  /** What the agent was told; null when the log starts in the middle of a turn. */
  prompt: string | null;
  startedAt: string | null;
  /** Null while the turn goes on. */
  endedAt: string | null;
  steps: TimelineStep[];
  /** Older steps left out of `steps`. */
  stepsOmitted: number;
  /** Every step by kind, the omitted ones included. */
  counts: Partial<Record<TimelineStepKind, number>>;
  /** The agent's words after its last step, as Markdown. */
  answer: string | null;
  /** The plan it made for a person to accept. */
  plan?: string;
  /** Why the turn ended without an answer: a provider's or the CLI's error. */
  error: string | null;
  /** Files the turn's edits name. */
  files: string[];
  /** What the model had read when it answered last, in tokens; null when the log does not say. */
  contextTokens: number | null;
}

/** Size limits: a log is written by the agent, so nothing in it may grow without bound. */
export const TIMELINE_LIMITS = {
  turns: 50,
  steps: 200,
  files: 200,
  prompt: 20_000,
  answer: 40_000,
  note: 4_000,
  text: 400,
  output: 6_000,
} as const;

/** Reads one CLI's session log line by line. A line it does not know changes nothing and never throws. */
export interface TimelineReader {
  push(line: string): void;
  readonly turns: readonly TimelineTurn[];
  /** Turns dropped from the start. */
  readonly turnsOmitted: number;
}

export interface TimelineReaderOptions {
  /** Masks secrets. It sees each text whole, before the text is cut to its limit. */
  clean?: (text: string) => string;
}

/** An adapter's log format; `version` rises when the same log reads differently. */
export interface TimelineFormat {
  readonly version: number;
  createReader(options?: TimelineReaderOptions): TimelineReader;
}

const head = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text);
/** The end says how a command went. */
const tail = (text: string, max: number) => (text.length > max ? `…${text.slice(-max)}` : text);

const CHECKS: readonly [TimelineCheckKind, RegExp][] = [
  [
    'test',
    /\b(?:vitest|jest|pytest|playwright test|ctest|phpunit|rspec|(?:go|cargo|dotnet|swift|flutter|mix|deno|bun) test|(?:npm|pnpm|yarn|make|gradlew?|mvn)\b[^|;&\n]*\btest\b|node --test)\b/,
  ],
  [
    'build',
    /\b(?:(?:go|cargo|dotnet|swift|flutter|docker) build|(?:npm|pnpm|yarn)\b[^|;&\n]*\bbuild\b|cmake --build|pio run|vite build|gradlew? (?:assemble|build)\w*|mvn (?:package|install)|xcodebuild|tsc)\b|(?:^|[;&|]\s*)make(?:\s*$|\s+(?:all|build)\b)/,
  ],
  [
    'lint',
    /\b(?:eslint|ruff|flake8|golangci-lint|clippy|prettier|(?:npm|pnpm|yarn|make)\b[^|;&\n]*\blint)\b/,
  ],
];

const BROWSER_TOOL = /^mcp__playwright__browser_/;
export const isBrowserTool = (name: string): boolean => BROWSER_TOOL.test(name);

/** A Playwright MCP call in short: "click Sign in", "navigate http://localhost:5173/". */
export function browserStepText(name: string, detail: string): string {
  return `${name.replace(BROWSER_TOOL, '').replaceAll('_', ' ')} ${detail}`.trim();
}

/**
 * Whether what follows a check in its command decides how the command ends: `npm test | tail` and
 * `make; echo done` end well also when the check failed.
 */
function endsOtherwise(rest: string, pipefail: boolean): boolean {
  let after = rest
    .replace(/\\\n/g, ' ')
    .replace(/"(?:\\.|[^"\\])*"|'[^']*'/g, '')
    .replace(/&>|[<>]&/g, '')
    .replaceAll('&&', '')
    .replace(/[;\s]+$/, '');
  if (pipefail) after = after.replace(/(?<!\|)\|(?!\|)/g, '');
  return /[;|&\n]/.test(after);
}

/** The check a command runs, when the way the command ends says how the check went. */
export function checkKindOf(command: string): TimelineCheckKind | null {
  const pipefail = /\bpipefail\b/.test(command);
  for (const [kind, pattern] of CHECKS) {
    const last = [...command.matchAll(new RegExp(pattern, 'g'))].at(-1);
    if (last && !endsOtherwise(command.slice(last.index + last[0].length), pipefail)) return kind;
  }
  return null;
}

/** Folds prompts, words, steps and results into turns within the limits. */
export class TimelineBuilder {
  readonly turns: TimelineTurn[] = [];
  turnsOmitted = 0;
  private seq = 0;
  private readonly open = new Map<string, TimelineStep>();
  private readonly clean: (text: string) => string;

  constructor(options: TimelineReaderOptions = {}) {
    this.clean = options.clean ?? ((text) => text);
  }

  /** The last turn, or one without a prompt for a log that starts midway. */
  private current(at: string | null): TimelineTurn {
    return this.turns.at(-1) ?? this.add(null, at);
  }

  private add(prompt: string | null, at: string | null): TimelineTurn {
    const turn: TimelineTurn = {
      id: String(++this.seq),
      prompt: prompt === null ? null : head(this.clean(prompt), TIMELINE_LIMITS.prompt),
      startedAt: at,
      endedAt: null,
      steps: [],
      stepsOmitted: 0,
      counts: {},
      answer: null,
      error: null,
      files: [],
      contextTokens: null,
    };
    this.turns.push(turn);
    if (this.turns.length > TIMELINE_LIMITS.turns) {
      this.turns.shift();
      this.turnsOmitted++;
    }
    return turn;
  }

  start(prompt: string | null, at: string | null): void {
    this.end(at);
    this.add(prompt, at);
  }

  /** The agent's words: the answer, until a step follows them. */
  say(text: string, at: string | null): void {
    const words = this.clean(text.trim());
    if (!words) return;
    // Words after the end belong to the turn that ended: a log splits one message over lines.
    const turn = this.current(at);
    turn.answer = head(turn.answer ? `${turn.answer}\n\n${words}` : words, TIMELINE_LIMITS.answer);
  }

  /** The plan the agent made, for a person to accept. A new one replaces it. */
  plan(text: string): void {
    const turn = this.turns.at(-1);
    const plan = this.clean(text.trim());
    if (turn && plan) turn.plan = head(plan, TIMELINE_LIMITS.answer);
  }

  /** The size of the conversation as the model last had it. */
  context(tokens: number): void {
    const turn = this.turns.at(-1);
    if (turn && tokens > 0) turn.contextTokens = tokens;
  }

  private append(turn: TimelineTurn, step: TimelineStep): void {
    turn.steps.push(step);
    turn.counts[step.kind] = (turn.counts[step.kind] ?? 0) + 1;
    if (turn.steps.length > TIMELINE_LIMITS.steps) {
      const dropped = turn.steps.shift()!;
      this.open.delete(dropped.id);
      turn.stepsOmitted++;
    }
  }

  step(
    step: { id: string; kind: TimelineStepKind; text: string; files?: string[] },
    at: string | null,
  ): void {
    const turn = this.current(at);
    // A step after the end: a hook sent the agent back to work without a new prompt.
    turn.endedAt = null;
    turn.error = null;
    if (turn.answer !== null) {
      this.append(turn, {
        id: `${step.id}:note`,
        kind: 'note',
        text: head(turn.answer, TIMELINE_LIMITS.note),
        state: 'ok',
        check: null,
        output: null,
        at,
      });
      turn.answer = null;
    }
    const added: TimelineStep = {
      id: step.id,
      kind: step.kind,
      text: head(this.clean(step.text.trim()), TIMELINE_LIMITS.text),
      state: 'running',
      check: step.kind === 'command' ? checkKindOf(step.text) : null,
      output: null,
      at,
    };
    this.append(turn, added);
    this.open.set(step.id, added);
    for (const file of step.files ?? []) {
      if (file && !turn.files.includes(file) && turn.files.length < TIMELINE_LIMITS.files)
        turn.files.push(head(file, TIMELINE_LIMITS.text));
    }
  }

  /** The result of a step; one for a step that is not known is ignored. */
  result(id: string, ok: boolean, output: string): void {
    const step = this.open.get(id);
    if (!step) return;
    this.open.delete(id);
    step.state = ok ? 'ok' : 'failed';
    const text = output.trim();
    if (text && (!ok || step.kind === 'command'))
      step.output = tail(this.clean(text), TIMELINE_LIMITS.output);
  }

  /** The turn ended on an error instead of an answer. */
  fail(message: string, at: string | null): void {
    this.current(at).error = head(this.clean(message.trim()), TIMELINE_LIMITS.note) || null;
    this.end(at);
  }

  end(at: string | null): void {
    const turn = this.turns.at(-1);
    if (!turn || turn.endedAt !== null) return;
    turn.endedAt = at ?? turn.steps.at(-1)?.at ?? turn.startedAt ?? new Date(0).toISOString();
    for (const step of this.open.values()) step.state = 'stopped';
    this.open.clear();
  }
}
