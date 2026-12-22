/** OpenCode's events, as the runner script logs them, read as turns (`opencode run --format json`). */
import {
  TimelineBuilder,
  type TimelineFormat,
  type TimelineReader,
  type TimelineReaderOptions,
  type TimelineStepKind,
  withoutPersona,
} from '@emberline/adapter-sdk';

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const str = (value: unknown): string => (typeof value === 'string' ? value : '');

const MAX_LINE = 2 * 1024 * 1024;

const TOOL_KINDS: Readonly<Record<string, TimelineStepKind>> = {
  read: 'read',
  write: 'edit',
  edit: 'edit',
  patch: 'edit',
  apply_patch: 'edit',
  shell: 'command',
  bash: 'command',
  glob: 'search',
  grep: 'search',
  webfetch: 'web',
  websearch: 'web',
  subagent: 'agent',
  task: 'agent',
};
/** The live browser's tools as OpenCode names them: the server, then the tool. */
const BROWSER_TOOL = /^emberline_browser_browser_/;
const TOOL_TEXT = ['command', 'path', 'filePath', 'pattern', 'query', 'url', 'description'];

class OpenCodeTimelineReader implements TimelineReader {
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
    let event: unknown;
    try {
      event = JSON.parse(line);
    } catch {
      return;
    }
    if (!isObject(event)) return;
    const at =
      typeof event.timestamp === 'number' && Number.isFinite(event.timestamp) && event.timestamp < 8.64e15
        ? new Date(event.timestamp).toISOString()
        : null;
    const part = isObject(event.part) ? event.part : {};
    if (event.type === 'prompt') this.builder.start(withoutPersona(str(event.text)), at);
    else if (event.type === 'text') this.builder.say(str(part.text), at);
    else if (event.type === 'tool_use') this.tool(part, at);
    else if (event.type === 'step_finish' && part.reason === 'stop') this.builder.end(at);
    else if (event.type === 'error' && isObject(event.error))
      this.builder.fail(str(event.error.message) || 'OpenCode reported an error', at);
  }

  private tool(part: Json, at: string | null): void {
    const id = str(part.id);
    if (!id) return;
    const name = str(part.tool);
    const state = isObject(part.state) ? part.state : {};
    const input = isObject(state.input) ? state.input : {};
    if (BROWSER_TOOL.test(name)) {
      const detail = ['url', 'element', 'text', 'key'].map((key) => str(input[key])).find(Boolean) ?? '';
      const text = `${name.replace(BROWSER_TOOL, '').replaceAll('_', ' ')} ${detail}`.trim();
      this.builder.step({ id, kind: 'browser', text, files: [] }, at);
      this.finish(id, state);
      return;
    }
    const kind = Object.hasOwn(TOOL_KINDS, name) ? TOOL_KINDS[name]! : 'tool';
    const file = str(input.path) || str(input.filePath);
    this.builder.step(
      {
        id,
        kind,
        text: TOOL_TEXT.map((key) => str(input[key])).find(Boolean) ?? name.replaceAll(/[_-]+/g, ' '),
        files: kind === 'edit' && file ? [file] : [],
      },
      at,
    );
    this.finish(id, state);
  }

  private finish(id: string, state: Json): void {
    if (state.status === 'completed') this.builder.result(id, true, str(state.output));
    else if (state.status === 'error') this.builder.result(id, false, str(state.error) || str(state.output));
  }
}

export const openCodeTimeline: TimelineFormat = {
  version: 2,
  createReader: (options) => new OpenCodeTimelineReader(options),
};
