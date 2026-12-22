import { describe, expect, it } from 'vitest';
import { BrowserCallWatch } from './browser-proxy.js';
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
