/**
 * What `emberline-browser-mcp` does with the messages between a CLI and `playwright-mcp`: it passes
 * them on unchanged and reports each tool call to core under Claude Code's name for it. So the live
 * browser and the run's page see every agent's steps alike, whatever its CLI prints about them.
 */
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
