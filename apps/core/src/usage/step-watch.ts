/**
 * Where a run at work stands between two steps, from the log its agent writes. A step is one answer of
 * the model with the commands it asked for. Claude Code, Codex and OpenCode log its tokens and the end
 * of its commands before they ask the model again, so a run paused right then loses no work. Only what a
 * log grew by is read, so this can be asked often.
 */
import path from 'node:path';
import {
  type Candidate,
  claudeReader,
  codexSessions,
  isRecord,
  jsonlIn,
  type LineReader,
  MAX_LINE_BYTES,
  openCodeReader,
  openUnder,
  parseRecord,
  realHomeOf,
  recentFiles,
} from './claude-usage.js';
import { ownCodexReader, runClock, type RunLogRow } from './run-turns.js';

export interface StepState {
  /** Changes with every answer that is logged. */
  steps: number;
  /** What the next call of the model takes at least: the last one again, whose text it is sent with. */
  nextTokens: number;
  /** The last step's commands have all ended, and it was not the agent's last word. */
  between: boolean;
}

const CHUNK = 256 * 1024;
/** How often Codex's sessions are listed to find the run's own. */
const LOOK_FOR_SESSION_MS = 3_000;
/** OpenCode logs a command only when it has ended, so just after a step it is known that none runs. */
const JUST_ENDED_MS = 2_000;
/** A subagent that logged nothing for this long is not at work any more. */
const SUBAGENT_QUIET_MS = 5 * 60_000;
/** These are not commands: the subagent they started has a log of its own. */
const SUBAGENT_TOOLS = new Set(['Agent', 'Task']);

/** What the lines of one log say about its last step. */
interface Step {
  /** Its commands and tools that have not ended. */
  open: Set<string>;
  /** It asked for any: without one it was the last word of the turn. */
  called: boolean;
  /** When it ended, where only that tells that nothing is open (OpenCode); else null. */
  endedAt: number | null;
}
type StepReader = (step: Step, obj: Record<string, unknown>) => void;

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

function claudeSteps(): StepReader {
  let message = '';
  return (step, obj) => {
    const msg = isRecord(obj.message) ? obj.message : null;
    const blocks = Array.isArray(msg?.content) ? msg.content.filter(isRecord) : [];
    if (obj.type === 'user') {
      for (const block of blocks) if (block.type === 'tool_result') step.open.delete(text(block.tool_use_id));
      return;
    }
    if (obj.type !== 'assistant') return;
    // A message is logged block by block. A new one answers all results before it.
    if (text(msg?.id) !== message) {
      message = text(msg?.id);
      step.open.clear();
      step.called = false;
    }
    for (const block of blocks) {
      if (block.type !== 'tool_use') continue;
      // Once it said that its task is finished, only a closing word follows.
      step.called = !text(block.name).endsWith('ticket_complete');
      if (!SUBAGENT_TOOLS.has(text(block.name))) step.open.add(text(block.id));
    }
  };
}

function codexSteps(): StepReader {
  let called = false;
  return (step, obj) => {
    const payload = isRecord(obj.payload) ? obj.payload : null;
    const type = text(payload?.type);
    if (type.endsWith('_call_output')) step.open.delete(text(payload?.call_id));
    else if (type.endsWith('_call') && text(payload?.call_id)) {
      step.open.add(text(payload?.call_id));
      called = true;
    } else if (type === 'token_count') {
      step.called = called;
      called = false;
    }
  };
}

function openCodeSteps(): StepReader {
  let called = false;
  return (step, obj) => {
    if (obj.type === 'tool_use') called = true;
    // The agent was started again: no step of this start has ended.
    if (obj.type === 'prompt') step.endedAt = 0;
    if (obj.type !== 'step_finish') return;
    step.called = called;
    called = false;
    step.endedAt = typeof obj.timestamp === 'number' ? obj.timestamp : null;
  };
}

/** One log, read on from where the last look ended. */
class LogTail {
  readonly step: Step = { open: new Set(), called: false, endedAt: null };
  /** The tokens of each answer; Claude logs one several times. */
  readonly answers = new Map<string, number>();
  lastAt = 0;
  lastTokens = 0;
  private offset = 0;
  private index = 0;
  private parts: Buffer[] = [];
  private length = 0;

  constructor(
    private readonly tokens: LineReader,
    private readonly steps: StepReader,
  ) {}

  /** False when the log is shorter than what was read of it: it is another one. */
  async read(realHome: string, file: Candidate): Promise<boolean> {
    if (file.size < this.offset) return false;
    if (file.size === this.offset) return true;
    const opened = await openUnder(realHome, file.rel);
    if (!opened) return true;
    try {
      const buffer = Buffer.alloc(CHUNK);
      while (this.offset < opened.size) {
        const want = Math.min(CHUNK, opened.size - this.offset);
        const { bytesRead } = await opened.handle.read(buffer, 0, want, this.offset);
        if (bytesRead === 0) break;
        this.offset += bytesRead;
        this.take(buffer.subarray(0, bytesRead), file);
      }
    } finally {
      await opened.handle.close().catch(() => undefined);
    }
    return true;
  }

  private take(chunk: Buffer, file: Candidate): void {
    let from = 0;
    for (let nl = chunk.indexOf(10); nl !== -1; nl = chunk.indexOf(10, from)) {
      this.keep(chunk.subarray(from, nl));
      // A line that is too long is skipped, as it is when the tokens are counted.
      if (this.length <= MAX_LINE_BYTES) this.line(Buffer.concat(this.parts).toString('utf8'), file);
      this.index += 1;
      this.parts = [];
      this.length = 0;
      from = nl + 1;
    }
    this.keep(chunk.subarray(from));
  }

  private keep(piece: Buffer): void {
    this.length += piece.length;
    if (this.length > MAX_LINE_BYTES) this.parts = [];
    else if (piece.length > 0) this.parts.push(Buffer.from(piece));
  }

  private line(line: string, file: Candidate): void {
    const obj = parseRecord(line);
    if (obj) this.steps(this.step, obj);
    const turn = this.tokens(line, file, this.index);
    if (!turn) return;
    const { input, output, cacheRead, cacheCreation } = turn.tokens;
    this.lastTokens = input + output + cacheRead + cacheCreation;
    this.lastAt = turn.ts;
    this.answers.set(turn.key, this.lastTokens);
  }
}

export class StepWatch {
  private readonly runs = new Map<
    string,
    { tails: Map<string, LogTail>; session?: string; lookedAt: number }
  >();

  constructor(
    private readonly homeDir: string,
    private readonly now: () => number = Date.now,
  ) {}

  /** Forgets every run but these. */
  keep(runIds: ReadonlySet<string>): void {
    for (const id of this.runs.keys()) if (!runIds.has(id)) this.runs.delete(id);
  }

  /** Null while the agent logged no answer, and for one whose log does not tell its steps. */
  async look(run: RunLogRow & { id: string }): Promise<StepState | null> {
    const realHome = await realHomeOf(this.homeDir);
    if (!realHome) return null;
    const known = this.runs.get(run.id) ?? { tails: new Map<string, LogTail>(), lookedAt: 0 };
    this.runs.set(run.id, known);

    if (run.agent === 'codex') {
      // Looked for again now and then: a run that goes on begins a new session.
      const list = this.now() - known.lookedAt >= LOOK_FOR_SESSION_MS;
      if (list) known.lookedAt = this.now();
      const { from, within } = runClock(run, this.now());
      const rels = list ? await codexSessions(realHome) : known.session ? [known.session] : [];
      for (const file of await recentFiles(realHome, rels, from)) {
        const tail = await this.tail(known.tails, realHome, file, () => [
          ownCodexReader(run.worktreePath, within),
          codexSteps(),
        ]);
        if (tail.answers.size === 0) continue;
        known.session = file.rel;
        return this.stateOf([tail]);
      }
      return null;
    }

    if (run.agent !== 'claude' && run.agent !== 'opencode') return null;
    const rel = run.transcriptPath ? path.relative(this.homeDir, run.transcriptPath) : '..';
    if (rel.startsWith('..')) return null;
    const openCode = run.agent === 'opencode';
    const subagents = openCode
      ? []
      : await jsonlIn(realHome, path.join(rel.replace(/\.jsonl$/, ''), 'subagents'));
    const tails: LogTail[] = [];
    for (const each of [rel, ...subagents]) {
      const [file] = await recentFiles(realHome, [each], 0);
      if (!file) {
        if (each === rel) return null;
        continue;
      }
      tails.push(
        await this.tail(known.tails, realHome, file, () =>
          openCode ? [openCodeReader(), openCodeSteps()] : [claudeReader(), claudeSteps()],
        ),
      );
    }
    return this.stateOf(tails);
  }

  private async tail(
    tails: Map<string, LogTail>,
    realHome: string,
    file: Candidate,
    readers: () => [LineReader, StepReader],
  ): Promise<LogTail> {
    let tail = tails.get(file.rel) ?? new LogTail(...readers());
    if (!(await tail.read(realHome, file))) {
      tail = new LogTail(...readers());
      await tail.read(realHome, file);
    }
    tails.set(file.rel, tail);
    return tail;
  }

  private stateOf([main, ...others]: LogTail[]): StepState | null {
    if (!main || main.answers.size === 0) return null;
    const atWork = others.filter((t) => t.step.called && this.now() - t.lastAt < SUBAGENT_QUIET_MS);
    const { step } = main;
    return {
      steps: [main, ...others].reduce((sum, t) => sum + t.answers.size, 0),
      nextTokens: Math.max(
        main.lastTokens,
        atWork.reduce((sum, t) => sum + t.lastTokens, 0),
      ),
      between:
        step.called &&
        (step.endedAt === null || this.now() - step.endedAt < JUST_ENDED_MS) &&
        [main, ...atWork].every((t) => t.step.open.size === 0),
    };
  }
}
