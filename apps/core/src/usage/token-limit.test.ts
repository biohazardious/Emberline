import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Run, Ticket, TicketUsage } from '@emberline/protocol';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type AgentHarness, startAgentHarness, wgit } from '../test-agent-harness.js';
import { authHeaders } from '../test-utils.js';
import { StepWatch } from './step-watch.js';
import { TicketUsageService } from './ticket-usage.js';
import { TokenLimitService } from './token-limit.js';

const MILLION = 1_000_000;

let h: AgentHarness;
let usage: TicketUsageService;
let limit: TokenLimitService;
let project: { id: string; path: string };

/** Stand-in for Claude Code and Codex: writes its hook token and its arguments, then stays alive. */
const standIn = (dir: string) =>
  [
    '#!/bin/sh',
    `printf '%s\\n' "$@" > "${dir}/.args-$EMBERLINE_RUN_ID" && mv "${dir}/.args-$EMBERLINE_RUN_ID" "${dir}/args-$EMBERLINE_RUN_ID"`,
    `printf %s "$EMBERLINE_HOOK_TOKEN" > "${dir}/.token-$EMBERLINE_RUN_ID"`,
    `mv "${dir}/.token-$EMBERLINE_RUN_ID" "${dir}/token-$EMBERLINE_RUN_ID"`,
    'while read line; do :; done',
    '',
  ].join('\n');

beforeEach(async () => {
  h = await startAgentHarness();
  const file = path.join(h.t.dir, 'agent.sh');
  writeFileSync(file, standIn(h.t.dir), { mode: 0o755 });
  h.t.config.claudeCommand = file;
  process.env.EMBERLINE_CODEX_COMMAND = file;
  const home = path.resolve(h.t.config.transcriptsDir, '../..');
  usage = new TicketUsageService(h.t.db, h.t.runs, home);
  limit = new TokenLimitService(h.t.db, h.t.runs, usage, new StepWatch(home));
  project = await h.gitProject();
});
afterEach(async () => {
  delete process.env.EMBERLINE_CODEX_COMMAND;
  limit.stop();
  usage.stop();
  await h.close();
});

const setLimit = (tokens: number | null) =>
  h.t.app.inject({
    method: 'PUT',
    url: `/api/projects/${project.id}/token-limit`,
    payload: { tokens },
    headers: authHeaders(h.cookie),
  });

/** The log of a Claude session whose steps used `tokens`; the last one's command ended unless `running`. */
function log(name: string, tokens: number[], running = false): string {
  mkdirSync(h.t.config.transcriptsDir, { recursive: true });
  const file = path.join(h.t.config.transcriptsDir, `${name}.jsonl`);
  const lines = tokens.flatMap((input_tokens, i) => {
    const answer = {
      type: 'assistant',
      timestamp: new Date().toISOString(),
      message: {
        id: `m${i}`,
        model: 'claude-opus-5-6',
        content: [{ type: 'tool_use', id: `t${i}`, name: 'Bash' }],
        usage: { input_tokens, output_tokens: 0 },
      },
    };
    const result = { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: `t${i}` }] } };
    return running && i === tokens.length - 1 ? [answer] : [answer, result];
  });
  writeFileSync(file, lines.map((line) => `${JSON.stringify(line)}\n`).join(''));
  return file;
}

async function started(
  body = 'Do it',
  permissionMode?: string,
): Promise<{ ticket: Ticket; id: string; token: string }> {
  const ticket: Ticket = (
    await h.api('POST', `/api/projects/${project.id}/tickets`, { title: 'Big task', body })
  ).json();
  const { run } = (await h.api('POST', `/api/tickets/${ticket.id}/start`, { permissionMode })).json() as {
    run: Run;
  };
  return { ticket, id: run.id, token: await h.waitFile(`token-${run.id}`) };
}

/** Tells core that the run's agent works on, with its session and its log. */
async function works(id: string, token: string, transcript?: string) {
  const payload = { session_id: 'session-1', ...(transcript ? { transcript_path: transcript } : {}) };
  await h.hook(id, 'SessionStart', token, payload);
  await h.hook(id, 'UserPromptSubmit', token, payload);
  await h.hook(id, 'PreToolUse', token, { ...payload, tool_name: 'Bash' });
}
const get = (id: string) => h.t.runs.getRun(id);
const args = (id: string) => readFileSync(path.join(h.t.dir, `args-${id}`), 'utf8');

async function goOn(id: string): Promise<string> {
  rmSync(path.join(h.t.dir, `token-${id}`));
  expect((await h.api('POST', `/api/runs/${id}/resume`, {})).statusCode).toBe(200);
  return h.waitFile(`token-${id}`);
}

describe('the token limit per task', () => {
  it('is off until someone sets one, and takes only sensible numbers', async () => {
    const url = `/api/projects/${project.id}/token-limit`;
    expect((await h.api('GET', url)).json()).toEqual({ tokens: null });
    expect((await setLimit(5)).statusCode).toBe(400);
    expect((await setLimit(5 * MILLION)).json()).toEqual({ tokens: 5 * MILLION });
    expect((await setLimit(null)).json()).toEqual({ tokens: null });

    const { id, token } = await started();
    await works(id, token, log('a', [900 * MILLION]));
    await limit.check();
    expect(get(id).state).toBe('working');
  });

  it('pauses before the step that would pass it, asks, and goes on for as many tokens again', async () => {
    await setLimit(MILLION);
    const { ticket, id, token } = await started();
    const file = log('a', [300_000, 300_000]);
    await works(id, token, file);
    await limit.check();
    expect(get(id).state).toBe('working');

    log('a', [300_000, 300_000, 350_000], true);
    await limit.check();
    await limit.check();
    // A step is still running: it is not cut off.
    expect(get(id).state).toBe('working');
    writeFileSync(path.join(get(id).worktreePath, 'half-done.txt'), 'x');
    log('a', [300_000, 300_000, 350_000]);
    await limit.check();
    expect(get(id)).toMatchObject({
      state: 'waiting_input',
      endedAt: null,
      terminalId: null,
      status: { kind: 'needs_you', reason: 'token_limit', detail: '950000/1000000' },
    });
    expect((await h.api('GET', `/api/tickets/${ticket.id}/usage`)).json() as TicketUsage).toMatchObject({
      totalTokens: 950_000,
      tokenLimit: MILLION,
    });

    // The closed agent's last hook, a reconcile pass, another start and a clean-up change nothing.
    expect((await h.hook(id, 'SessionEnd', token)).statusCode).toBe(401);
    await h.t.runs.reconcile();
    expect((await h.api('POST', `/api/tickets/${ticket.id}/start`, {})).statusCode).toBe(409);
    expect((await h.api('DELETE', `/api/tickets/${ticket.id}`)).statusCode).toBe(409);
    expect(get(id).state).toBe('waiting_input');
    await expect.poll(async () => (await h.t.ptyd.get().list()).sessions.length).toBe(0);

    const next = await goOn(id);
    expect(args(id)).toContain('--resume\nsession-1');
    expect(existsSync(path.join(get(id).worktreePath, 'half-done.txt'))).toBe(true);
    await works(id, next, file);
    const more = [300_000, 300_000, 350_000, 350_000];
    log('a', more);
    await limit.check();
    expect(get(id).state).toBe('working');
    log('a', [...more, 400_000]);
    await limit.check();
    expect(get(id).status.detail).toBe('1700000/1000000');
  });

  it('takes a step each time a person lets it go on, even when one step needs more than the limit', async () => {
    await setLimit(100_000);
    const { id, token } = await started();
    const file = log('a', [150_000]);
    await works(id, token, file);
    await limit.check();
    expect(get(id).status.reason).toBe('token_limit');

    // Its log still ends where it was paused until its next answer.
    await works(id, await goOn(id), file);
    await limit.check();
    await limit.check();
    expect(get(id).state).toBe('working');
    log('a', [150_000, 150_000]);
    await limit.check();
    expect(get(id).status.detail).toBe('300000/100000');
  });

  it('leaves a run alone that finishes before it can be paused', async () => {
    await setLimit(MILLION);
    const { id, token } = await started();
    await works(id, token, log('a', [2 * MILLION], true));
    await limit.check();
    await h.hook(id, 'Stop', token);
    await limit.check();
    expect(get(id).state).toBe('done');
  });

  it('counts the earlier runs of the task, and a person who starts it again allows more', async () => {
    await setLimit(MILLION);
    const first = await started();
    await works(first.id, first.token, log('a', [2 * MILLION]));
    await h.api('POST', `/api/runs/${first.id}/stop`, {});
    await expect.poll(() => get(first.id).endedAt, { timeout: 10_000 }).not.toBeNull();
    const { run } = (await h.api('POST', `/api/tickets/${first.ticket.id}/start`, {})).json() as { run: Run };
    const token = await h.waitFile(`token-${run.id}`);
    await works(run.id, token, log('b', [400_000]));
    await limit.check();
    expect(get(run.id).state).toBe('working');
    log('b', [400_000, 400_000]);
    await limit.check();
    expect(get(run.id).status.reason).toBe('token_limit');
  });

  it('can be stopped while it is paused', async () => {
    await setLimit(MILLION);
    const { id, token } = await started();
    await works(id, token, log('a', [2 * MILLION]));
    await limit.check();
    expect(get(id).state).toBe('waiting_input');
    await h.api('POST', `/api/runs/${id}/stop`, {});
    expect(get(id)).toMatchObject({ state: 'failed', cancelled: true, status: { reason: 'stopped' } });
    expect(existsSync(get(id).worktreePath)).toBe(true);
  });

  it('pauses an agent whose steps it cannot read, and hands its cut-off instruction over again', async () => {
    const { ticket, id, token } = await started('[Preferred Agent: codex · Model: auto]\nDo it', 'auto');
    expect(get(id).agent).toBe('codex');
    await works(id, token);
    // Its first turn is over; a person asks for more, and that turn passes the limit.
    await h.hook(id, 'Stop', token);
    await h.t.ptyd.get().kill(get(id).terminalId!, 'SIGKILL');
    await expect
      .poll(async () => {
        await h.t.runs.reconcile();
        return get(id).endedAt;
      })
      .not.toBeNull();
    rmSync(path.join(h.t.dir, `token-${id}`));
    await h.api('POST', `/api/runs/${id}/prompt`, { text: 'Also add a dark theme' });
    await works(id, await h.waitFile(`token-${id}`));

    await setLimit(MILLION);
    const tokens = { totalTokens: 3 * MILLION } as TicketUsage;
    let now = 0;
    const unread = { look: async () => null, keep: () => undefined };
    const usage = { ofTicket: async () => tokens };
    const fixed = new TokenLimitService(h.t.db, h.t.runs, usage, unread, { now: () => now });
    await fixed.check();
    await fixed.check();
    expect(get(id).state).toBe('working');
    now += 15_000;
    await fixed.check();
    fixed.stop();
    expect(get(id).status.reason).toBe('token_limit');
    writeFileSync(path.join(get(id).worktreePath, 'theme.css'), 'x');

    await goOn(id);
    const told = args(id);
    expect(told).toContain('it was paused at its token limit');
    expect(told).toContain('theme.css');
    expect(told.match(/Also add a dark theme/g)).toHaveLength(1);
    expect(wgit(get(id).worktreePath, 'branch', '--show-current')).toContain(ticket.key.toLowerCase());
  });
});
