import { COMPLETION_INSTRUCTION } from '@emberline/adapter-claude';
import {
  browserStepText,
  type HookPayloadLike,
  isBrowserTool,
  TimelineBuilder,
  type TimelineFormat,
  type TimelineReader,
  type TimelineReaderOptions,
  type TimelineStepKind,
  type TimelineTurn,
  withoutPersona,
} from '@emberline/adapter-sdk';
import { type RunTimeline, withoutGroupGuidance } from '@emberline/protocol';
import { createHash } from 'node:crypto';
import { type FileHandle, open, realpath } from 'node:fs/promises';
import { StringDecoder } from 'node:string_decoder';
import { DOCKER_PROMPT_PARAGRAPH } from '../docker/engine.js';
import { TARGET_SYSTEM_PROMPT } from '../factory/target-system.js';
import { WRITING_INSTRUCTIONS } from '../i18n.js';
import { BRANCH_NOTE } from './branching.js';
import { sessionLog } from '../sign-ins.js';
import { MAX_TRANSCRIPT_BYTES } from './transcript-usage.js';

/** A prompt as the person wrote it: without the role and the instructions Emberline adds for the agent. */
function asWritten(prompt: string): string {
  // What follows it is Emberline's too, also what it tells of the installed SDKs.
  let text = withoutPersona(prompt).split(`\n\n${TARGET_SYSTEM_PROMPT}`)[0]!.trimEnd();
  for (const added of [BRANCH_NOTE, COMPLETION_INSTRUCTION, DOCKER_PROMPT_PARAGRAPH, ...WRITING_INSTRUCTIONS])
    if (text.endsWith(added)) text = text.slice(0, -added.length).trimEnd();
  return text;
}

/** Read in pieces, so a long log never holds the event loop for its whole length. */
const CHUNK_BYTES = 1024 * 1024;
/** A line that grows past this is dropped as it arrives (an image, a pasted file). */
const MAX_LINE_CHARS = 2 * 1024 * 1024;
/** Logs kept parsed, the most recently read ones. */
const MAX_OPEN_LOGS = 12;
/** What one answer to the browser may weigh, in characters of text. */
const MAX_TIMELINE_CHARS = 1_500_000;

interface OpenLog {
  ino: number;
  offset: number;
  decoder: StringDecoder;
  /** Text after the last newline, completed by the next read. */
  carry: string;
  /** Inside a line that is too long, until its newline. */
  skipping: boolean;
  reader: TimelineReader;
  /** The format and the secrets it was read with. */
  key: string;
}

type LogProblem = NonNullable<RunTimeline['logUnreadable']>;
export type LogRead = Pick<TimelineReader, 'turns' | 'turnsOmitted'> | { problem: LogProblem };

/** Session logs as turns. Each is read once and then only from where the last read ended. */
export class SessionLogs {
  private readonly logs = new Map<string, OpenLog>();
  /** One read per file at a time: two would push the same lines twice. */
  private readonly reading = new Map<string, Promise<LogRead>>();

  constructor(private readonly root: string) {}

  async read(logged: string, format: TimelineFormat, options: LogOptions): Promise<LogRead> {
    const log = sessionLog(logged, this.root);
    if (!log) return { problem: 'failed' };
    let real: string;
    try {
      // The real path must stay inside the root too (a symlink planted by an agent).
      real = await realpath(log.file);
      if (!real.startsWith(`${await realpath(log.root)}/`)) return { problem: 'failed' };
    } catch (error) {
      return { problem: (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'failed' };
    }
    const before = this.reading.get(real) ?? Promise.resolve();
    const read = before
      .then(() => this.readOn(real, format, options))
      .catch((): LogRead => {
        this.logs.delete(real);
        return { problem: 'failed' };
      });
    this.reading.set(real, read);
    try {
      return await read;
    } finally {
      if (this.reading.get(real) === read) this.reading.delete(real);
    }
  }

  private async readOn(real: string, format: TimelineFormat, options: LogOptions): Promise<LogRead> {
    let file: FileHandle | undefined;
    try {
      file = await open(real, 'r');
      const stat = await file.stat();
      if (!stat.isFile()) return { problem: 'failed' };
      if (stat.size > MAX_TRANSCRIPT_BYTES) return { problem: 'too_large' };
      const key = `${format.version}:${options.secretsKey}`;
      let log = this.logs.get(real);
      if (!log || log.ino !== stat.ino || log.key !== key || stat.size < log.offset) {
        log = {
          ino: stat.ino,
          offset: 0,
          decoder: new StringDecoder('utf8'),
          carry: '',
          skipping: false,
          reader: format.createReader({ clean: options.clean }),
          key,
        };
      }
      // Most recently read last.
      this.logs.delete(real);
      this.logs.set(real, log);
      for (const oldest of this.logs.keys()) {
        if (this.logs.size <= MAX_OPEN_LOGS) break;
        this.logs.delete(oldest);
      }
      const buffer = Buffer.alloc(Math.min(CHUNK_BYTES, Math.max(1, stat.size - log.offset)));
      while (log.offset < stat.size) {
        const { bytesRead } = await file.read(buffer, 0, buffer.length, log.offset);
        if (bytesRead === 0) break;
        log.offset += bytesRead;
        push(log, log.decoder.write(buffer.subarray(0, bytesRead)));
      }
      return { turns: log.reader.turns, turnsOmitted: log.reader.turnsOmitted };
    } finally {
      await file?.close();
    }
  }
}

function push(log: OpenLog, text: string): void {
  const lines = (log.carry + text).split('\n');
  log.carry = lines.pop() ?? '';
  for (const line of lines) {
    if (log.skipping) log.skipping = false;
    else if (line) log.reader.push(line);
  }
  if (log.carry.length > MAX_LINE_CHARS || log.skipping) {
    log.skipping = true;
    log.carry = '';
  }
}

export interface LogOptions {
  clean: NonNullable<TimelineReaderOptions['clean']>;
  /** Changes with the known secrets: a log read before a secret was known is read again. */
  secretsKey: string;
}

export const secretsKeyOf = (secrets: readonly string[]) =>
  createHash('sha256').update(JSON.stringify(secrets)).digest('hex');

export interface HookEvent {
  id: number;
  at: Date;
  type: string;
  payload: unknown;
}

const HOOK_TOOL_KINDS: Record<string, TimelineStepKind> = {
  Read: 'read',
  Edit: 'edit',
  Write: 'edit',
  Bash: 'command',
  Grep: 'search',
  Glob: 'search',
  WebFetch: 'web',
  WebSearch: 'web',
};

/** The tools of CLIs that name them their own way (Antigravity). */
const OTHER_TOOL_KINDS: readonly [RegExp, TimelineStepKind][] = [
  [/^(?:read_file|view_file|view_file_outline|view_code_item)$/, 'read'],
  [/^(?:write_file|write_to_file|edit_file|replace|(?:multi_)?replace_file_content)$/, 'edit'],
  [/^(?:run_command|run_shell_command|command_status|send_command_input)$/, 'command'],
  [/^(?:grep_search|find_by_name|codebase_search|list_dir|list_directory|glob)$/, 'search'],
  [/^(?:search_web|read_url_content|web_fetch|google_web_search)$/, 'web'],
];
const toolKind = (tool: string): TimelineStepKind =>
  isBrowserTool(tool)
    ? 'browser'
    : Object.hasOwn(HOOK_TOOL_KINDS, tool)
      ? HOOK_TOOL_KINDS[tool]!
      : (OTHER_TOOL_KINDS.find(([names]) => names.test(tool))?.[1] ?? 'tool');

/**
 * What a CLI's own hook message says the tool works on (`read_file: src/app.ts`). Input it could not
 * sum up arrives as the start of its JSON: then the first value is what it is about.
 */
function messageDetail(tool: string, message: string): string {
  if (!message.startsWith(`${tool}: `)) return '';
  const about = message.slice(tool.length + 2).trim();
  return about.startsWith('{') ? (/:\s*"([^"]+)"/.exec(about)?.[1] ?? '') : about;
}

/** The value a browser step is about, from its summary (`element: Save · ref: e12`). */
const browserDetail = (summary: string): string =>
  /^(?:url|element|text|key|filename): (.+?)(?: · |$)/.exec(summary)?.[1] ?? '';

const CHANGED = 'Worktree updated: ';

/**
 * Turns from what hooks and the exit status told Emberline. It shows only what they said: a tool's
 * name without its input stays a name, and a CLI that reports nothing between start and end has no steps.
 */
export function timelineFromHooks(
  run: { agent: string; prompt: string },
  events: readonly HookEvent[],
  options: TimelineReaderOptions = {},
): Pick<TimelineReader, 'turns' | 'turnsOmitted'> {
  const builder = new TimelineBuilder(options);
  /** Steps not finished yet, oldest first: an agent may use several tools at once. */
  let openSteps: { id: string; tool: string; message: string }[] = [];
  /** Ends that arrived before their start; the CLI sends each hook on its own. */
  let endedEarly: string[] = [];
  const finish = (tool: string, message: string, ok: boolean, output: string) => {
    const exact = openSteps.find((step) => step.tool === tool && step.message === message);
    if (!exact && message.startsWith(`${tool}: `)) {
      endedEarly.push(message);
      return;
    }
    const step = exact ?? openSteps.findLast((open) => open.tool === tool) ?? openSteps.at(-1);
    if (!step) return;
    openSteps = openSteps.filter((open) => open !== step);
    builder.result(step.id, ok, output);
  };
  const text = (payload: HookPayloadLike, key: string) => {
    const value = payload[key];
    return typeof value === 'string' ? value : '';
  };
  const words = (value: string) => withoutGroupGuidance(value).replace(/\s+/g, ' ').trim();
  /** Emberline's record of a prompt and the CLI's hook for it are one turn, whichever came first. */
  const begin = (raw: string, at: string) => {
    const prompt = asWritten(raw);
    const last = builder.turns.at(-1);
    const untouched = last && last.endedAt === null && last.steps.length === 0 && last.answer === null;
    if (untouched && (!prompt || (last.prompt !== null && words(last.prompt) === words(prompt)))) return;
    builder.start(prompt || null, at);
    openSteps = [];
    endedEarly = [];
  };
  for (const event of events) {
    const payload = (event.payload ?? {}) as HookPayloadLike;
    const at = event.at.toISOString();
    switch (event.type) {
      case 'launching':
        if (run.prompt) builder.start(asWritten(run.prompt), at);
        break;
      case 'respawning':
      case 'prompt_sent':
        begin(text(payload, 'text'), at);
        break;
      case 'resumed':
        // After a respawn, `respawning` already told the prompt.
        if (payload.live === true) begin(text(payload, 'text'), at);
        break;
      case 'UserPromptSubmit': {
        const prompt = text(payload, 'prompt');
        begin(prompt === 'started' ? '' : prompt, at);
        break;
      }
      case 'PreToolUse': {
        const tool = text(payload, 'tool_name');
        // The wrapper's own "Executing codex CLI task" says nothing about the work.
        if (!tool || tool === run.agent) break;
        const message = text(payload, 'message');
        const detail = text(payload, 'tool_input_summary');
        const changed = message.startsWith(CHANGED) ? message.slice(CHANGED.length) : '';
        const kind = toolKind(tool);
        const id = String(event.id);
        const about = messageDetail(tool, message);
        builder.step(
          {
            id,
            kind,
            text:
              kind === 'browser'
                ? browserStepText(tool, browserDetail(detail))
                : changed || detail || about || tool.replace(/^mcp__/, '').replaceAll('_', ' '),
            files: tool === 'Edit' && about ? [about] : [],
          },
          at,
        );
        const early = endedEarly.indexOf(message);
        if (early >= 0) {
          endedEarly.splice(early, 1);
          builder.result(id, true, '');
        } else openSteps.push({ id, tool, message });
        break;
      }
      case 'PostToolUse':
        finish(
          text(payload, 'tool_name'),
          text(payload, 'message'),
          payload.tool_failed !== true,
          text(payload, 'tool_output'),
        );
        break;
      case 'AgentMessage':
        builder.say(text(payload, 'message'), at);
        break;
      case 'Stop':
        builder.say(text(payload, 'last_assistant_message'), at);
        builder.end(at);
        break;
      case 'StopFailure':
        builder.fail(
          text(payload, 'message') || text(payload, 'error_details') || text(payload, 'error'),
          at,
        );
        break;
      default:
        break;
    }
  }
  return { turns: builder.turns, turnsOmitted: builder.turnsOmitted };
}

const weight = (turn: TimelineTurn) =>
  (turn.prompt?.length ?? 0) +
  (turn.answer?.length ?? 0) +
  (turn.plan?.length ?? 0) +
  turn.steps.reduce((sum, step) => sum + step.text.length + (step.output?.length ?? 0) + 120, 200);

/** States in which the agent has an open turn. */
const IN_TURN: ReadonlySet<string> = new Set(['starting', 'working', 'waiting_input']);

/** When the agent stopped, null while it works. A finished session may stay open long after its last turn. */
export function stoppedAt(run: { state: string; stateChangedAt: Date; endedAt: Date | null }): string | null {
  const changed = IN_TURN.has(run.state) ? null : run.stateChangedAt;
  const first = changed && run.endedAt && run.endedAt < changed ? run.endedAt : (changed ?? run.endedAt);
  return first?.toISOString() ?? null;
}

/**
 * The turns as the browser gets them: copies, paths relative to the worktree, a turn closed when the
 * agent is not at work, and older turns first without their steps, then left out, to stay in size.
 */
export function presentTurns(
  read: Pick<TimelineReader, 'turns' | 'turnsOmitted'>,
  options: {
    worktree: string | null;
    /** When the agent stopped; null while it works. */ stoppedAt: string | null;
  },
): Pick<RunTimeline, 'turns' | 'turnsOmitted'> {
  const root = options.worktree ? `${options.worktree.replace(/\/+$/, '')}/` : null;
  const relative = (value: string) => (root ? value.replaceAll(root, '') : value);
  const turns: RunTimeline['turns'] = [];
  let left = MAX_TIMELINE_CHARS;
  for (const [back, turn] of [...read.turns].reverse().entries()) {
    const stopped = back === 0 && turn.endedAt === null ? options.stoppedAt : null;
    let shown: RunTimeline['turns'][number] = {
      ...turn,
      prompt: turn.prompt === null ? null : asWritten(turn.prompt),
      endedAt: turn.endedAt ?? stopped,
      steps: turn.steps.map((step) => ({
        ...step,
        text: relative(step.text),
        state: stopped && step.state === 'running' ? 'stopped' : step.state,
      })),
      counts: { ...turn.counts },
      point: null,
      files: turn.files.filter((f) => !f.startsWith('/') || (root && f.startsWith(root))).map(relative),
    };
    // The last turn is always whole: its limits already bound it.
    if (back > 0 && weight(shown) > left)
      shown = { ...shown, steps: [], stepsOmitted: turn.stepsOmitted + turn.steps.length };
    if (back > 0 && weight(shown) > left) break;
    left -= weight(shown);
    turns.push(shown);
  }
  turns.reverse();
  return { turns, turnsOmitted: read.turnsOmitted + read.turns.length - turns.length };
}
