import { createServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { afterEach, describe, expect, it } from 'vitest';
import { connectAll, type ConnectedServer, createToolsServer, namedTools, serversOf } from './tools-proxy.js';

/** A stdio MCP server without the SDK: one tool that answers with a variable of its environment. */
const STDIO = `
const say = (id, result) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\\n');
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params } = JSON.parse(line);
  if (method === 'initialize') say(id, { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 's', version: '1' } });
  if (method === 'tools/list') say(id, { tools: [{ name: 'look', description: 'Looks.', inputSchema: { type: 'object' } }] });
  if (method === 'tools/call') say(id, { content: [{ type: 'text', text: [process.env.MY_KEY, process.env.EMBERLINE_HOOK_TOKEN].join() }] });
});`;

let http: HttpServer | undefined;
let connected: ConnectedServer[] = [];
afterEach(async () => {
  await Promise.allSettled(connected.map(({ client }) => client.close()));
  connected = [];
  http?.closeAllConnections();
  http?.close();
  delete process.env.EMBERLINE_HOOK_TOKEN;
});

/** An HTTP MCP server that wants a key and has a tool of the same name. */
async function httpServer(key: string): Promise<string> {
  http = createServer((req, res) => {
    if (req.headers.authorization !== `Bearer ${key}`) return void res.writeHead(401).end();
    const server = new McpServer({ name: 'h', version: '1' });
    server.registerTool('look', { description: 'Looks afar.' }, () => ({
      content: [{ type: 'text', text: 'afar' }],
    }));
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    void server.connect(transport).then(() => transport.handleRequest(req, res));
  });
  await new Promise<void>((resolve) => http!.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(http.address() as AddressInfo).port}/mcp`;
}

describe('emberline-tools-mcp', () => {
  it('serves the tools of a program and of an address with a key, and reports their calls', async () => {
    process.env.EMBERLINE_HOOK_TOKEN = 'of the run';
    const url = await httpServer('k1');
    const problems: string[] = [];
    connected = await connectAll(
      {
        near: { command: process.execPath, args: ['-e', STDIO], env: { MY_KEY: 'secret' } },
        far: { type: 'http', url, headers: { Authorization: 'Bearer k1' } },
        locked: { type: 'http', url },
        gone: { command: '/does/not/exist' },
      },
      (message) => problems.push(message),
    );
    expect(connected.map((s) => s.id)).toEqual(['near', 'far']);
    expect(problems.map((p) => p.split(':')[0]).sort()).toEqual(['gone', 'locked']);

    const reports: unknown[] = [];
    const server = createToolsServer(Promise.resolve(connected), (event, { tool_name }) =>
      reports.push([event, tool_name]),
    );
    const client = new Client({ name: 'test', version: '1' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);
    const { tools } = await client.listTools();
    expect(tools.map((x) => [x.name, x.description])).toEqual([
      ['near_look', '[near] Looks.'],
      ['far_look', '[far] Looks afar.'],
    ]);
    const text = async (name: string) =>
      ((await client.callTool({ name })).content as { text: string }[])[0]!.text;
    // Its own key, and nothing of the run.
    expect(await text('near_look')).toBe('secret,');
    expect(await text('far_look')).toBe('afar');
    expect(reports).toEqual([
      ['PreToolUse', 'mcp__near__look'],
      ['PostToolUse', 'mcp__near__look'],
      ['PreToolUse', 'mcp__far__look'],
      ['PostToolUse', 'mcp__far__look'],
    ]);
    await client.close();
  });

  it('gives every tool a name of its own that is not too long', () => {
    const server = (id: string, ...names: string[]) =>
      ({ id, tools: names.map((name) => ({ name, inputSchema: { type: 'object' } })) }) as ConnectedServer;
    const long = 'x'.repeat(60);
    const names = [...namedTools([server('a', 'one', long), server('b', 'one', `${long}y`)]).keys()];
    expect(names).toEqual(['a_one', 'x'.repeat(40), 'b_one', `${'x'.repeat(36)}_2`]);
  });

  it('has no servers when the variable is missing or broken', () => {
    expect(serversOf(undefined)).toEqual({});
    expect(serversOf('{')).toEqual({});
    expect(serversOf('{"a":{"command":1}}')).toEqual({});
    expect(serversOf('{"a":{"command":"x"}}')).toEqual({ a: { command: 'x' } });
  });

  it('fills in variables a person named', () => {
    process.env.TOOLS_PROXY_TEST = 'a "b"';
    const env = { A: '${TOOLS_PROXY_TEST}', B: '${NOT_THERE_X:-c}', C: '${NOT_THERE_X}' };
    expect(serversOf(JSON.stringify({ a: { command: 'x', env } })).a?.env).toEqual({
      A: 'a "b"',
      B: 'c',
      C: '${NOT_THERE_X}',
    });
    delete process.env.TOOLS_PROXY_TEST;
  });
});
