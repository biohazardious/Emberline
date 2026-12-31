/** What `emberline-tools-mcp` does: connects to MCP servers and serves the tools of all as one server. */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { CallToolRequestSchema, ListToolsRequestSchema, type Tool } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import type { ToolReporter } from './report.js';

/** `npx` may have to download the server first. */
const CONNECT_MS = 45_000;
/** As long as the CLIs wait for Emberline's own tools. */
const CALL_MS = 7 * 60_000;
/** Model providers take no longer names; a CLI puts the server's name before it. */
const MAX_NAME = 40;

const ServerSpec = z.object({
  type: z.enum(['stdio', 'sse', 'http']).optional(),
  command: z.string().optional(),
  args: z.array(z.string()).optional(),
  env: z.record(z.string(), z.string()).optional(),
  url: z.string().optional(),
  headers: z.record(z.string(), z.string()).optional(),
});
export type ServerSpec = z.infer<typeof ServerSpec>;

export interface ConnectedServer {
  id: string;
  client: Client;
  tools: Tool[];
}

/** `${NAME}` and `${NAME:-otherwise}` are filled in from the environment, as Claude Code does. */
const filled = (_: string, text: unknown): unknown =>
  typeof text === 'string'
    ? text.replace(
        /\$\{(\w+)(?::-([^}]*))?\}/g,
        (all, name: string, otherwise?: string) => process.env[name] ?? otherwise ?? all,
      )
    : text;

/** The servers in the variable; none when it is missing or no JSON of them. */
export function serversOf(json: string | undefined): Record<string, ServerSpec> {
  if (!json) return {};
  try {
    return z.record(z.string(), ServerSpec).parse(JSON.parse(json, filled));
  } catch {
    return {};
  }
}

/** The environment of the CLI, without what belongs to Emberline: another program needs none of it. */
function inherited(): Record<string, string> {
  return Object.fromEntries(
    Object.entries(process.env).flatMap(([name, value]) =>
      value === undefined || name.startsWith('EMBERLINE_') ? [] : [[name, value]],
    ),
  );
}

function transportOf(spec: ServerSpec): Transport {
  if (spec.command)
    return new StdioClientTransport({
      command: spec.command,
      args: spec.args ?? [],
      env: { ...inherited(), ...spec.env },
      stderr: 'inherit',
    });
  if (!spec.url) throw new Error('it has neither a command nor an address');
  const options = { requestInit: { headers: spec.headers ?? {} } };
  return spec.type === 'sse'
    ? new SSEClientTransport(new URL(spec.url), options)
    : new StreamableHTTPClientTransport(new URL(spec.url), options);
}

async function connect(id: string, spec: ServerSpec): Promise<ConnectedServer> {
  const client = new Client({ name: 'emberline', version: '1.0.0' });
  try {
    await client.connect(transportOf(spec), { timeout: CONNECT_MS });
    const tools: Tool[] = [];
    let cursor: string | undefined;
    do {
      const page = await client.listTools({ cursor }, { timeout: CONNECT_MS });
      tools.push(...page.tools);
      cursor = page.nextCursor;
    } while (cursor);
    return { id, client, tools };
  } catch (error) {
    await client.close().catch(() => undefined);
    throw error;
  }
}

/** Connects to every server at once. One that does not answer is left out: the run goes on without it. */
export async function connectAll(
  servers: Record<string, ServerSpec>,
  log: (message: string) => void,
): Promise<ConnectedServer[]> {
  const all = await Promise.all(
    Object.entries(servers).map(([id, spec]) =>
      connect(id, spec).catch((error: unknown) => {
        log(`${id}: ${error instanceof Error ? error.message : String(error)}`);
        return null;
      }),
    ),
  );
  return all.filter((server) => server !== null);
}

interface Served {
  server: ConnectedServer;
  tool: Tool;
}

/** Every tool under its own name; one that two servers have, or that is too long, gets another. */
export function namedTools(servers: readonly ConnectedServer[]): Map<string, Served> {
  const all = servers.flatMap((server) => server.tools.map((tool): Served => ({ server, tool })));
  const count = new Map<string, number>();
  for (const { tool } of all) count.set(tool.name, (count.get(tool.name) ?? 0) + 1);
  const named = new Map<string, Served>();
  for (const served of all) {
    const { name } = served.tool;
    const wanted = (count.get(name)! > 1 ? `${served.server.id}_${name}` : name).slice(0, MAX_NAME);
    let free = wanted;
    for (let n = 2; named.has(free); n++) free = `${wanted.slice(0, MAX_NAME - 4)}_${n}`;
    named.set(free, served);
  }
  return named;
}

export function createToolsServer(connected: Promise<ConnectedServer[]>, report: ToolReporter): Server {
  const tools = connected.then(namedTools);
  const server = new Server({ name: 'emberline-tools', version: '1.0.0' }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [...(await tools)].map(([name, { server: from, tool }]) => ({
      ...tool,
      name,
      description: `[${from.id}] ${tool.description ?? ''}`.trim(),
    })),
  }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params }, { signal }) => {
    const served = (await tools).get(params.name);
    if (!served) throw new Error(`There is no tool named ${params.name}.`);
    // The name Claude Code would report it under.
    const told = `mcp__${served.server.id}__${served.tool.name}`;
    report('PreToolUse', { tool_name: told });
    try {
      return await served.server.client.callTool(
        { name: served.tool.name, arguments: params.arguments },
        undefined,
        { timeout: CALL_MS, signal },
      );
    } finally {
      report('PostToolUse', { tool_name: told });
    }
  });
  return server;
}
