import { rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Run } from '@emberline/protocol';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { localCommandExecutor, setCommandExecutor } from './command-exec.js';
import { runs } from './db/schema.js';
import { STUCK_PROMPT } from './runs/cut-off.js';
import { type AgentHarness, startAgentHarness } from './test-agent-harness.js';

/** An agent at work in a real session, with real programs under it; only the clock is moved. */
let h: AgentHarness;
const SERVER = "require('http').createServer().listen(0, () => require('fs').writeFileSync('up', ''))";

beforeEach(async () => {
  setCommandExecutor(localCommandExecutor);
  h = await startAgentHarness();
  const standIn = path.join(h.t.dir, 'agent.sh');
  // Told to by its prompt, it runs a server as a command and waits for it.
  writeFileSync(
    standIn,
    [
      '#!/bin/bash',
      `printf '%s\\n' "$@" > "${h.t.dir}/.args-$EMBERLINE_RUN_ID" && mv "${h.t.dir}/.args-$EMBERLINE_RUN_ID" "${h.t.dir}/args-$EMBERLINE_RUN_ID"`,
      `printf %s "$EMBERLINE_HOOK_TOKEN" > "${h.t.dir}/.t" && mv "${h.t.dir}/.t" "${h.t.dir}/token-$EMBERLINE_RUN_ID"`,
      `case "$*" in *"serve it"*) bash -c "\\"${process.execPath}\\" -e \\"${SERVER}\\"; true"; echo "the server ended" ;; esac`,
      'while read -r line; do :; done',
      '',
    ].join('\n'),
    { mode: 0o755 },
  );
  h.t.config.claudeCommand = standIn;
});
afterEach(async () => {
  vi.useRealTimers();
  await h.close();
});

async function working(prompt: string, session = 's-1'): Promise<{ run: Run; token: string }> {
  const project = await h.gitProject();
  const run: Run = (await h.api('POST', '/api/runs', { projectId: project.id, prompt })).json();
  return { run, token: await begin(run.id, prompt, session) };
}
async function begin(id: string, prompt: string, session: string): Promise<string> {
  const token = await h.waitFile(`token-${id}`);
  await h.hook(id, 'SessionStart', token, { session_id: session });
  await h.hook(id, 'UserPromptSubmit', token, { prompt });
  return token;
}
async function watch(minutes: number) {
  vi.useFakeTimers({ toFake: ['Date'] });
  for (let i = 0; i < minutes; i++) {
    vi.setSystemTime(Date.now() + 60_000);
    await h.t.runs.reconcile();
  }
}
/** The wait before the new start is over. */
async function due(id: string) {
  vi.useRealTimers();
  for (const file of ['args', 'token']) rmSync(path.join(h.t.dir, `${file}-${id}`), { force: true });
  h.t.db
    .update(runs)
    .set({ autoRetryAt: new Date(Date.now() - 1) })
    .where(eq(runs.id, id))
    .run();
  await h.t.scheduler.tick();
}
const status = (id: string) => h.t.runs.attentionOf(h.t.runs.getRun(id));
const events = (id: string) => h.t.runs.get(id).events;

it(
  'ends a server the agent waits for, and the agent goes on in the same session',
  { timeout: 30_000 },
  async () => {
    const { run, token } = await working('serve it');
    await h.hook(run.id, 'PreToolUse', token, { tool_name: 'Bash', tool_input: { command: 'dotnet run' } });
    await h.waitFile(path.relative(h.t.dir, path.join(run.worktreePath, 'up')));
    await watch(4);
    expect(events(run.id).map((e) => e.type)).not.toContain('program_ended');
    await watch(3);
    const ended = events(run.id).find((e) => e.type === 'program_ended');
    expect(ended?.payload).toMatchObject({ message: expect.stringContaining('Emberline ended the program') });
    expect(h.t.runs.getRun(run.id)).toMatchObject({
      state: 'working',
      terminalId: run.terminalId,
      endedAt: null,
    });
    await expect.poll(() => h.t.runs.screen(run.id)).toContain('the server ended');
  },
);

it(
  'starts an agent that hangs again in its conversation, twice, then stops and says so',
  { timeout: 60_000 },
  async () => {
    const { run } = await working('build it');
    for (let i = 0; i < 2; i++) {
      await watch(22);
      expect(status(run.id)).toMatchObject({
        attention: null,
        status: { kind: 'waiting', reason: 'goes_on' },
      });
      await due(run.id);
      const args = await h.waitFile(`args-${run.id}`);
      expect(args).toContain('s-1');
      expect(args).toContain(STUCK_PROMPT);
      await begin(run.id, 'x', 's-1');
    }
    await watch(22);
    expect(status(run.id)).toMatchObject({
      state: 'failed',
      lastEvent: 'agent_stuck',
      status: { kind: 'needs_you', detail: expect.stringContaining('Continue with another agent') },
    });
  },
);

it('one that repeats itself starts in a new conversation', { timeout: 30_000 }, async () => {
  const { run, token } = await working('test it');
  for (let i = 0; i < 13; i++) {
    const call = { tool_name: 'Bash', message: 'Bash: npm test' };
    await h.hook(run.id, 'PreToolUse', token, call);
    await h.hook(run.id, 'PostToolUse', token, { ...call, tool_output: 'passed' });
  }
  await watch(1);
  expect(h.t.runs.getRun(run.id).state).toBe('rate_limited');
  await due(run.id);
  const args = await h.waitFile(`args-${run.id}`);
  expect(args).not.toContain('s-1');
  expect(args).toContain('test it');
  expect(args).toContain(STUCK_PROMPT);
});

it('one that handed in its result is done', { timeout: 30_000 }, async () => {
  const { run, token } = await working('build it');
  h.t.runs.recordCompletion(run.id, token, { summary: 'built', handoff: '', blockers: [] });
  await watch(22);
  expect(h.t.runs.getRun(run.id)).toMatchObject({
    state: 'done',
    lastEvent: 'stuck_finished',
    cancelled: false,
  });
});
