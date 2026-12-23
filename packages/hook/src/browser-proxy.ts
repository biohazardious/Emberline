/**
 * What `emberline-browser-mcp` does with the messages between a CLI and `playwright-mcp`: it passes
 * them on, unchanged but for where a page is saved (`savedAside`), and reports each tool call to core
 * under Claude Code's name for it. So the live browser and the run's page see every agent's steps
 * alike, whatever its CLI prints about them.
 */
import path from 'node:path';
import type { Readable } from 'node:stream';
import { StringDecoder } from 'node:string_decoder';
import type { ToolReporter } from './report.js';

const PREFIX = 'mcp__playwright__';
/** Of a call's arguments only these are told; core shows them as the step's words. */
const TOLD = ['url', 'element', 'text', 'key', 'filename', 'command'];

interface Message {
  id?: string | number;
  method?: string;
  params?: { name?: unknown; arguments?: unknown; requestId?: string | number };
}

function parse(line: string): Message | null {
  try {
    const value: unknown = JSON.parse(line);
    return value && typeof value === 'object' ? (value as Message) : null;
  } catch {
    return null;
  }
}

function told(args: unknown): Record<string, unknown> {
  if (!args || typeof args !== 'object') return {};
  return Object.fromEntries(Object.entries(args).filter(([key]) => TOLD.includes(key)));
}

/**
 * The messages of a stream, one a line. Not `readline`: since Node 24 it also ends a line at U+2028 and
 * U+2029, which JSON holds as they are, so a page with one in its text would break the message.
 */
export function eachLine(input: Readable, onLine: (line: string) => void, onEnd?: () => void): void {
  const decoder = new StringDecoder('utf8');
  const emit = (line: string) => onLine(line.endsWith('\r') ? line.slice(0, -1) : line);
  let parts: string[] = [];
  input.on('data', (chunk: Buffer) => {
    const [first = '', ...rest] = decoder.write(chunk).split('\n');
    parts.push(first);
    for (const next of rest) {
      emit(parts.join(''));
      parts = [next];
    }
  });
  input.on('end', () => {
    const left = parts.join('') + decoder.end();
    if (left) emit(left);
    onEnd?.();
  });
}

/**
 * A call that saves what it shows under a plain name (`login-page.yml`) saves it in `dir` instead.
 * Playwright puts such a file among the project's own, so a check that changed nothing seems to have,
 * and what the page showed, a typed password too, could be merged. A name with a folder is meant for
 * the project and stays, and so does the script `browser_run_code` reads.
 */
export function savedAside(line: string, dir: string): string {
  const message = parse(line);
  if (message?.method !== 'tools/call') return line;
  const { name, arguments: args } = message.params ?? {};
  if (typeof name !== 'string' || name.startsWith('browser_run_code')) return line;
  if (!args || typeof args !== 'object' || !('filename' in args)) return line;
  const { filename } = args;
  if (typeof filename !== 'string' || !filename) return line;
  const plain = path.normalize(filename);
  if (plain !== path.basename(plain) || plain === '.' || plain === '..') return line;
  return JSON.stringify({
    ...message,
    params: { ...message.params, arguments: { ...args, filename: path.join(dir, plain) } },
  });
}

export class BrowserCallWatch {
  private readonly open = new Map<string | number, string>();

  constructor(private readonly report: ToolReporter) {}

  /** A line the CLI sent to the server. */
  fromClient(line: string): void {
    const message = parse(line);
    if (message?.method === 'tools/call' && message.id !== undefined) {
      const name = message.params?.name;
      if (typeof name !== 'string') return;
      const tool = `${PREFIX}${name}`;
      this.open.set(message.id, tool);
      this.report('PreToolUse', { tool_name: tool, tool_input: told(message.params?.arguments) });
    } else if (message?.method === 'notifications/cancelled' && message.params?.requestId !== undefined) {
      this.end(message.params.requestId);
    }
  }

  /** A line the server answered with. */
  fromServer(line: string): void {
    const message = parse(line);
    // The server's own requests carry ids too, and a method.
    if (message?.id !== undefined && message.method === undefined) this.end(message.id);
  }

  private end(id: string | number): void {
    const tool = this.open.get(id);
    if (!tool) return;
    this.open.delete(id);
    this.report('PostToolUse', { tool_name: tool });
  }
}
