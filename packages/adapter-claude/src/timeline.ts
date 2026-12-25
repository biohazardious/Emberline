import {
  browserStepText,
  isBrowserTool,
  stripAnsi,
  TimelineBuilder,
  type TimelineFormat,
  type TimelineReader,
  type TimelineReaderOptions,
  type TimelineStepKind,
  withoutPersona,
} from '@emberline/adapter-sdk';

/**
 * Claude Code's session log: one JSON object per line. The format is not documented and grows between
 * releases, so only the entries named here are read, each field is checked, and the rest is skipped.
 */

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** A longer line is a pasted file or an image; reading it would hold the server up. */
const MAX_LINE = 2 * 1024 * 1024;

const TOOL_KINDS: Record<string, TimelineStepKind> = {
  Read: 'read',
  NotebookRead: 'read',
  Edit: 'edit',
  MultiEdit: 'edit',
  Write: 'edit',
  NotebookEdit: 'edit',
  Bash: 'command',
  Grep: 'search',
  Glob: 'search',
  LS: 'search',
  ToolSearch: 'search',
  WebFetch: 'web',
  WebSearch: 'web',
  Task: 'agent',
  Agent: 'agent',
};

/** What a browser step was about, best first. */
const BROWSER_TEXT = ['element', 'url', 'key', 'text', 'filename'];
/** What Claude Code itself writes for the turn that was cut off, when it opens a conversation again. */
const NO_RESPONSE = 'No response requested.';
const PLAN_TOOL = 'ExitPlanMode';
const PLAN_FILE = /\/\.claude\/plans\/[^/]+\.md$/;
const TOOL_TEXT = ['file_path', 'notebook_path', 'command', 'pattern', 'query', 'url', 'description', 'path'];

/** `mcp__playwright__browser_click` reads as "playwright browser click". */
const toolName = (name: string) =>
  name
    .replace(/^mcp__/, '')
    .replaceAll('__', ' ')
    .replaceAll('_', ' ')
    .trim() || 'tool';

function textOf(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((part): part is Json => isObject(part) && part.type === 'text')
    .map((part) => str(part.text))
    .filter(Boolean)
    .join('\n');
}

/** What the person or Emberline wrote, without what the CLI wraps around it; empty for the CLI's own lines. */
function promptOf(raw: string): string {
  const text = raw.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim();
  const command = /<command-name>([^<]*)<\/command-name>/.exec(text);
  if (command) {
    const args = /<command-args>([\s\S]*?)<\/command-args>/.exec(text)?.[1] ?? '';
    return `${command[1]!.trim()} ${args.trim()}`.trim();
  }
  if (/^<(?:local-command-|bash-|task-notification|command-)/.test(text)) return '';
  return withoutPersona(text);
}

/** All of a request's tokens, the ones read from the cache and the answer included. */
const contextOf = (usage: Json): number =>
  ['input_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens', 'output_tokens']
    .map((key) => usage[key])
    .reduce<number>((sum, value) => sum + (typeof value === 'number' ? value : 0), 0);

/** The picker's first question. */
function askedOf(input: Json): string {
  const first: unknown = Array.isArray(input.questions) ? input.questions[0] : undefined;
  return isObject(first) ? str(first.question) : '';
}

class ClaudeTimelineReader implements TimelineReader {
  private readonly builder: TimelineBuilder;

  constructor(options?: TimelineReaderOptions) {
    this.builder = new TimelineBuilder(options);
  }

  get turns() {
    return this.builder.turns;
  }

  get turnsOmitted() {
    return this.builder.turnsOmitted;
  }

  push(line: string): void {
    if (line.length > MAX_LINE) return;
    // Most lines are bookkeeping: do not parse what cannot matter.
    if (!/"type":\s*"(?:user|assistant|queued_command|turn_duration)"|"subtype"/.test(line)) return;
    let entry: unknown;
    try {
      entry = JSON.parse(line);
    } catch {
      return;
    }
    if (!isObject(entry) || entry.isSidechain === true) return;
    const at = Number.isNaN(Date.parse(str(entry.timestamp)))
      ? null
      : new Date(str(entry.timestamp)).toISOString();

    if (entry.type === 'attachment' && isObject(entry.attachment)) {
      // Sent while the agent worked.
      if (entry.attachment.type !== 'queued_command' || entry.attachment.commandMode === 'task-notification')
        return;
      const prompt = promptOf(textOf(entry.attachment.prompt));
      if (prompt) this.builder.start(prompt, at);
      return;
    }
    const message = isObject(entry.message) ? entry.message : undefined;
    if (!message) return;
    if (entry.isApiErrorMessage === true) this.builder.fail(textOf(message.content), at);
    else if (entry.type === 'assistant') this.assistant(message, at);
    else if (entry.type === 'user') this.user(entry, message, at);
  }

  private assistant(message: Json, at: string | null): void {
    if (!Array.isArray(message.content)) return;
    for (const part of message.content) {
      if (!isObject(part)) continue;
      if (part.type === 'text' && !(message.model === '<synthetic>' && part.text === NO_RESPONSE))
        this.builder.say(str(part.text), at);
      if (part.type !== 'tool_use' || !str(part.id)) continue;
      const name = str(part.name);
      const input = isObject(part.input) ? part.input : {};
      const file = str(input.file_path) || str(input.notebook_path);
      // In plan mode Claude writes the plan to a file of its own, then hands it over with this tool.
      if (name === PLAN_TOOL && str(input.plan)) {
        this.builder.plan(str(input.plan));
        continue;
      }
      if (PLAN_FILE.test(file)) continue;
      const browser = isBrowserTool(name);
      const kind = browser ? 'browser' : Object.hasOwn(TOOL_KINDS, name) ? TOOL_KINDS[name]! : 'tool';
      const detail = TOOL_TEXT.map((key) => str(input[key])).find(Boolean);
      const asked = name === 'AskUserQuestion' ? askedOf(input) : '';
      this.builder.step(
        {
          id: str(part.id),
          kind,
          text: asked
            ? `Asked: ${asked}`
            : browser
              ? browserStepText(name, BROWSER_TEXT.map((key) => str(input[key])).find(Boolean) ?? '')
              : kind === 'tool'
                ? toolName(name)
                : (detail ?? toolName(name)),
          files: kind === 'edit' && file ? [file] : [],
        },
        at,
      );
    }
    if (isObject(message.usage)) this.builder.context(contextOf(message.usage));
    if (message.stop_reason === 'end_turn') this.builder.end(at);
  }

  private user(entry: Json, message: Json, at: string | null): void {
    const content = message.content;
    if (Array.isArray(content)) {
      let results = false;
      for (const part of content) {
        if (!isObject(part) || part.type !== 'tool_result') continue;
        results = true;
        this.builder.result(str(part.tool_use_id), part.is_error !== true, stripAnsi(textOf(part.content)));
      }
      if (results) return;
    }
    if (entry.isMeta === true || entry.isCompactSummary === true) return;
    const text = textOf(content);
    if (text.startsWith('[Request interrupted by user')) return this.builder.end(at);
    const prompt = promptOf(text);
    if (prompt) this.builder.start(prompt, at);
  }
}

export const claudeTimeline: TimelineFormat = {
  version: 5,
  createReader: (options) => new ClaudeTimelineReader(options),
};
