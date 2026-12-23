import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { BrowserCallWatch, eachLine, savedAside } from './browser-proxy.js';
import { findRunEnv, type ProcReader } from './run-env.js';

describe('BrowserCallWatch', () => {
  function watching() {
    const reports: unknown[] = [];
    const watch = new BrowserCallWatch((event, payload) => reports.push([event, payload]));
    const client = (message: object) => watch.fromClient(JSON.stringify(message));
    const server = (message: object) => watch.fromServer(JSON.stringify(message));
    return { reports, watch, client, server };
  }

  it("reports a call under Claude Code's name for the tool, without arguments nobody reads", () => {
    const { reports, client, server } = watching();
    client({ id: 1, method: 'tools/list' });
    client({
      id: 2,
      method: 'tools/call',
      params: { name: 'browser_click', arguments: { element: 'Save', target: 'e3' } },
    });
    // A question of the server may use the same id.
    server({ id: 2, method: 'roots/list' });
    expect(reports).toHaveLength(1);
    server({ id: 2, result: {} });
    server({ id: 2, result: {} });
    expect(reports).toEqual([
      ['PreToolUse', { tool_name: 'mcp__playwright__browser_click', tool_input: { element: 'Save' } }],
      ['PostToolUse', { tool_name: 'mcp__playwright__browser_click' }],
    ]);
  });

  it('ends a cancelled call and lets through what is not a message', () => {
    const { reports, watch, client } = watching();
    watch.fromClient('not json');
    watch.fromServer('');
    client({ id: 'a', method: 'tools/call', params: { name: 'browser_wait_for' } });
    client({ method: 'notifications/cancelled', params: { requestId: 'a' } });
    expect(reports).toHaveLength(2);
  });
});

describe('eachLine', () => {
  it('ends a line at a newline only, however the bytes arrive', async () => {
    // JSON may hold these separators as they are, and Node 24's readline ends a line at them.
    const message = JSON.stringify({ text: 'a\u2028b\u2029c\u0085d çğ' });
    const lines: string[] = [];
    const input = new PassThrough();
    const ended = new Promise<void>((resolve) => eachLine(input, (line) => lines.push(line), resolve));
    for (const byte of Buffer.from(`${message}\n\n${message}\r\nlast`)) input.write(Buffer.from([byte]));
    input.end();
    await ended;
    expect(lines).toEqual([message, '', message, 'last']);
  });
});

describe('savedAside', () => {
  const call = (name: string, args: object) =>
    JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name, arguments: args } });
  const file = (name: string, filename: string) =>
    (JSON.parse(savedAside(call(name, { filename, depth: 2 }), '/w/.emberline/browser')) as Call).params
      .arguments;
  type Call = { params: { arguments: { filename: string; depth: number } } };

  it('saves a plain name out of the project', () => {
    const aside = { filename: '/w/.emberline/browser/login.yml', depth: 2 };
    expect(file('browser_snapshot', 'login.yml')).toEqual(aside);
    expect(file('browser_take_screenshot', './login.yml')).toEqual(aside);
  });

  it('leaves a chosen folder, a script to read and every other message alone', () => {
    for (const name of ['docs/login.png', '../login.png', '/tmp/login.png', '..', ''])
      expect(file('browser_take_screenshot', name).filename).toBe(name);
    expect(file('browser_run_code_unsafe', 'steps.js').filename).toBe('steps.js');
    for (const line of ['not json', '{"id":1,"method":"tools/list"}', call('browser_snapshot', {})])
      expect(savedAside(line, '/w')).toBe(line);
  });
});

describe('findRunEnv', () => {
  const run = 'EMBERLINE_RUN_ID=r1\0EMBERLINE_HOOK_TOKEN=tok=1\0EMBERLINE_BROWSER_TOOLS=1\0SECRET=x';
  const proc = (environ: Record<number, string>, parents: Record<number, number>): ProcReader => ({
    environ: (pid) => {
      if (environ[pid] === undefined) throw new Error('EACCES');
      return environ[pid];
    },
    stat: (pid) => `${pid} (my (odd) cli) S ${parents[pid]} 1 1`,
  });

  it('takes the variables of the server itself when the CLI passed them on', () => {
    const env = { EMBERLINE_RUN_ID: 'r', EMBERLINE_HOOK_TOKEN: 't', EMBERLINE_BROWSER_TOOLS: '0' };
    expect(findRunEnv(env, 5, proc({ 5: run }, { 5: 1 }))).toBe(env);
  });

  it('reads them from a parent, past one that keeps its environment to itself, and nothing else', () => {
    const found = findRunEnv({ HOME: '/h' }, 9, proc({ 8: 'PATH=/bin', 7: run }, { 9: 8, 8: 7, 7: 1 }));
    expect(found).toMatchObject({ HOME: '/h', EMBERLINE_RUN_ID: 'r1', EMBERLINE_HOOK_TOKEN: 'tok=1' });
    expect(found).not.toHaveProperty('SECRET');
  });

  it('finds nothing outside a run', () => {
    const env = { HOME: '/h' };
    expect(findRunEnv(env, 9, proc({ 9: 'PATH=/bin' }, { 9: 1 }))).toBe(env);
  });
});
