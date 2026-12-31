import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Run, RunDetail, Ticket } from '@emberline/protocol';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LAST_RESTORE_KEY } from './backups/files.js';
import { localCommandExecutor, setCommandExecutor } from './command-exec.js';
import { runs, tickets } from './db/schema.js';
import { unavailable } from './errors.js';
import { CUT_OFF_PROMPT } from './runs/cut-off.js';
import { TicketService } from './tickets/service.js';
import { type AgentHarness, startAgentHarness, wgit } from './test-agent-harness.js';

/** Work that stopped for a reason of its surroundings goes on by itself, and never twice or against a person. */

let h: AgentHarness;
beforeEach(async () => {
  h = await startAgentHarness();
  // The stand-in also writes down what it was started with.
  const file = h.t.config.claudeCommand!;
  writeFileSync(
    file,
    readFileSync(file, 'utf8').replace(
      '#!/bin/sh\n',
      `#!/bin/sh\nprintf '%s\\n' "$@" > "${h.t.dir}/.args-$EMBERLINE_RUN_ID" && mv "${h.t.dir}/.args-$EMBERLINE_RUN_ID" "${h.t.dir}/args-$EMBERLINE_RUN_ID"\n`,
    ),
  );
});
afterEach(async () => {
  setCommandExecutor(localCommandExecutor);
  vi.unstubAllEnvs();
  await h.close();
});

const typesOf = async (id: string) =>
  ((await h.api('GET', `/api/runs/${id}`)).json() as RunDetail).events.map((e) => e.type);
const count = async (id: string, type: string) => (await typesOf(id)).filter((t) => t === type).length;

/** A run at work: its agent took the prompt. */
async function working(projectId: string): Promise<{ run: Run; token: string }> {
  const run: Run = (await h.api('POST', '/api/runs', { projectId, prompt: 'build it' })).json();
  const token = await h.waitFile(`token-${run.id}`);
  await h.hook(run.id, 'SessionStart', token, { session_id: `s-${run.id}` });
  await h.hook(run.id, 'UserPromptSubmit', token, { prompt: 'build it' });
  return { run: h.t.runs.getRun(run.id), token };
}

/** What a runner restart does to a run: its session is gone. */
async function loseSession(id: string) {
  await h.t.ptyd.get().remove(h.t.runs.getRun(id).terminalId!);
  await h.t.runs.reconcile();
}

/** The wait before the automatic start is over. */
async function due(id: string) {
  rmSync(path.join(h.t.dir, `args-${id}`), { force: true });
  rmSync(path.join(h.t.dir, `token-${id}`), { force: true });
  h.t.db
    .update(runs)
    .set({ autoRetryAt: new Date(Date.now() - 1) })
    .where(eq(runs.id, id))
    .run();
  await h.t.scheduler.tick();
}

describe('a restart in the middle of a task', () => {
  it('the task waits, says so, and goes on in its conversation with a warning not to repeat steps', async () => {
    const project = await h.gitProject();
    const { run } = await working(project.id);
    await loseSession(run.id);
    expect(h.t.runs.attentionOf(h.t.runs.getRun(run.id))).toMatchObject({
      state: 'rate_limited',
      attention: null,
      status: { kind: 'waiting', reason: 'goes_on' },
    });
    await due(run.id);
    const args = await h.waitFile(`args-${run.id}`);
    expect(args).toContain(`s-${run.id}`);
    expect(args).toContain(CUT_OFF_PROMPT);
    expect(h.t.runs.getRun(run.id)).toMatchObject({ state: 'starting', endedAt: null, autoRetry: null });
  });

  it('one a person stopped stays stopped, also when the stop and the restart meet', async () => {
    const project = await h.gitProject();
    const { run } = await working(project.id);
    h.t.db.update(runs).set({ cancelledAt: new Date() }).where(eq(runs.id, run.id)).run();
    await loseSession(run.id);
    expect(h.t.runs.getRun(run.id)).toMatchObject({ state: 'failed', cancelled: true });
    await h.t.scheduler.tick();
    expect(h.t.runs.getRun(run.id).state).toBe('failed');
  });

  it('one stopped while it waits to go on does not go on', async () => {
    const project = await h.gitProject();
    const { run } = await working(project.id);
    await loseSession(run.id);
    await h.api('POST', `/api/runs/${run.id}/stop`, {});
    await due(run.id);
    expect(h.t.runs.getRun(run.id)).toMatchObject({ state: 'failed', cancelled: true });
    expect(await typesOf(run.id)).not.toContain('respawning');
  });

  it('one whose terminal a person closed does not go on', async () => {
    const project = await h.gitProject();
    const { run } = await working(project.id);
    await h.api('DELETE', `/api/terminals/${run.terminalId}`);
    await h.t.runs.reconcile();
    expect(h.t.runs.getRun(run.id)).toMatchObject({ state: 'failed', cancelled: false });
    expect(h.t.runs.attentionOf(h.t.runs.getRun(run.id)).status.detail).toContain('You closed its terminal');
  });

  it('gives up after three times in one turn', async () => {
    const project = await h.gitProject();
    const { run } = await working(project.id);
    for (let i = 0; i < 3; i += 1) {
      await loseSession(run.id);
      expect(h.t.runs.getRun(run.id).state).toBe('rate_limited');
      await due(run.id);
      const token = await h.waitFile(`token-${run.id}`);
      await h.hook(run.id, 'SessionStart', token, { session_id: `s-${run.id}` });
      await h.hook(run.id, 'UserPromptSubmit', token, { prompt: 'x' });
    }
    await loseSession(run.id);
    expect(h.t.runs.attentionOf(h.t.runs.getRun(run.id))).toMatchObject({
      state: 'failed',
      status: { detail: expect.stringContaining('no longer goes on by itself') },
    });
  });

  it('one whose turn was finished stays finished', async () => {
    const project = await h.gitProject();
    const { run, token } = await working(project.id);
    await h.hook(run.id, 'Stop', token);
    await loseSession(run.id);
    expect(h.t.runs.getRun(run.id).state).toBe('done');
  });

  it('a killed agent that still says goodbye did not finish its turn', async () => {
    const project = await h.gitProject();
    const { run, token } = await working(project.id);
    await h.hook(run.id, 'SessionEnd', token, { reason: 'other' });
    await loseSession(run.id);
    expect(h.t.runs.getRun(run.id).state).toBe('rate_limited');
  });

  it('one that never got to work starts from its beginning', async () => {
    const project = await h.gitProject();
    const run: Run = (await h.api('POST', '/api/runs', { projectId: project.id, prompt: 'build it' })).json();
    const token = await h.waitFile(`token-${run.id}`);
    await h.hook(run.id, 'SessionStart', token, { session_id: `s-${run.id}` });
    await loseSession(run.id);
    expect(h.t.runs.getRun(run.id)).toMatchObject({ state: 'queued', endedAt: null });
    await due(run.id);
    const args = await h.waitFile(`args-${run.id}`);
    expect(args).toContain('build it');
    expect(args).not.toContain(`s-${run.id}`);
  });

  it('a request the agent had not read yet is not lost', async () => {
    const project = await h.gitProject();
    const { run, token } = await working(project.id);
    await h.hook(run.id, 'Stop', token);
    await h.t.runs.closeHeldSession(run.id);
    rmSync(path.join(h.t.dir, `token-${run.id}`));
    await h.t.runs.resume(run.id, 'fix the build');
    await h.waitFile(`token-${run.id}`);
    await loseSession(run.id);
    await due(run.id);
    const args = await h.waitFile(`args-${run.id}`);
    // The person's words first, or the page would call the message Emberline's.
    expect(args).toContain(`fix the build\n\n${CUT_OFF_PROMPT}`);
  });

  it('a terminal core lost track of is ended first, so two agents never share the folder', async () => {
    const project = await h.gitProject();
    const { run } = await working(project.id);
    const lost = run.terminalId!;
    h.t.db.update(runs).set({ ptydSessionId: 'gone' }).where(eq(runs.id, run.id)).run();
    await h.t.runs.reconcile();
    expect(h.t.runs.getRun(run.id).state).toBe('rate_limited');
    await due(run.id);
    const { sessions } = await h.t.ptyd.get().list();
    expect(sessions.map((s) => s.id)).not.toContain(lost);
    expect(sessions.filter((s) => s.meta.runId === run.id)).toHaveLength(1);
  });

  it('one whose worktree is gone fails as before', async () => {
    const project = await h.gitProject();
    const { run } = await working(project.id);
    rmSync(run.worktreePath, { recursive: true, force: true });
    await loseSession(run.id);
    expect(h.t.runs.getRun(run.id).state).toBe('failed');
  });

  it('nothing goes on while the person lets agents only finish', async () => {
    const project = await h.gitProject();
    const { run } = await working(project.id);
    await loseSession(run.id);
    const { writeFinishing } = await import('./scheduler/finishing.js');
    writeFinishing(h.t.db, { since: new Date().toISOString(), quietAt: null } as never);
    await due(run.id);
    expect(h.t.runs.getRun(run.id).state).toBe('rate_limited');
  });
});

describe('checks that could not run', () => {
  const RETRY = 'checks_retry';
  const delays = (service: TicketService, ms: number[]) => {
    (service as unknown as { checkRetryDelaysMs: number[] }).checkRetryDelaysMs = ms;
  };

  /** A factory task whose agent committed work the project has a check for. */
  async function finishedTask() {
    const project = await h.gitProject();
    writeFileSync(
      path.join(project.path, 'package.json'),
      JSON.stringify({ name: 'x', scripts: { test: 'echo tested >> "$PWD/../checked"; true' } }),
    );
    wgit(project.path, 'add', '-A');
    wgit(project.path, 'commit', '-qm', 'app');
    await h.api('PATCH', '/api/factory/settings', { requireCompletionSignal: false });
    const ticket: Ticket = (
      await h.api('POST', `/api/projects/${project.id}/tickets`, { title: 'A', status: 'ready' })
    ).json();
    h.t.tickets.setAutoChain(project.id, true);
    await h.t.tickets.dispatchNextReadyTicket(project.id);
    const run = h.t.runs.list().find((r) => r.ticketId === ticket.id)!;
    const token = await h.waitFile(`token-${run.id}`);
    await h.hook(run.id, 'UserPromptSubmit', token);
    writeFileSync(path.join(run.worktreePath, 'a.js'), 'module.exports = 1;\n');
    wgit(run.worktreePath, 'add', '-A');
    wgit(run.worktreePath, 'commit', '-qm', 'work');
    return { project, ticket, run, token };
  }
  const statusOf = (id: string) =>
    h.t.db.select({ s: tickets.status }).from(tickets).where(eq(tickets.id, id)).get()?.s;
  const merges = (dir: string) => wgit(dir, 'log', '--format=%s').split('\n').length;

  /** The runner is away for the first `times` commands of the checks. */
  function runnerAway(times: number) {
    let left = times;
    setCommandExecutor(async (request) => {
      if (request.target === 'runner' && left > 0) {
        left -= 1;
        throw unavailable('ptyd_unavailable', 'the runner (ptyd) is not reachable');
      }
      return localCommandExecutor(request);
    });
  }

  it('run again by themselves, are no failure for the agent, and merge once', async () => {
    delays(h.t.tickets, [400, 50, 50]);
    const { project, ticket, run, token } = await finishedTask();
    runnerAway(2);
    await h.hook(run.id, 'Stop', token);
    await expect.poll(() => typesOf(run.id), { timeout: 20_000 }).toContain(RETRY);
    // Another dispatch meanwhile does not start the pass early, and the queue may end.
    await h.t.tickets.dispatchNextReadyTicket(project.id);
    expect(statusOf(ticket.id)).toBe('review');
    await expect.poll(() => statusOf(ticket.id), { timeout: 20_000 }).toBe('done');
    const types = await typesOf(run.id);
    expect(types.filter((t) => t === RETRY).length).toBeGreaterThan(0);
    expect(types).not.toContain('build_gate_failed');
    expect(types).not.toContain('build_gate_error');
    expect(types.filter((t) => t === 'merged_to_main')).toHaveLength(1);
    expect(existsSync(path.join(project.path, 'a.js'))).toBe(true);
    const before = merges(project.path);
    await new Promise((r) => setTimeout(r, 200));
    expect(merges(project.path)).toBe(before);
  }, 30_000);

  it('wait for a person after three tries', async () => {
    delays(h.t.tickets, [20, 20, 20]);
    const { ticket, run, token } = await finishedTask();
    runnerAway(1_000);
    await h.hook(run.id, 'Stop', token);
    await expect.poll(() => typesOf(run.id), { timeout: 20_000 }).toContain('build_gate_error');
    expect(await count(run.id, RETRY)).toBe(3);
    expect(await count(run.id, 'merged_to_main')).toBe(0);
    expect(h.t.runs.attentionOf(h.t.runs.getRun(run.id)).status).toMatchObject({ kind: 'needs_you' });
    expect(statusOf(ticket.id)).toBe('review');
  }, 30_000);

  it('say when they are tried again, and a stop meanwhile ends that', async () => {
    delays(h.t.tickets, [300]);
    const { ticket, run, token } = await finishedTask();
    runnerAway(2);
    await h.hook(run.id, 'Stop', token);
    await expect.poll(() => typesOf(run.id), { timeout: 20_000 }).toContain(RETRY);
    expect(h.t.runs.attentionOf(h.t.runs.getRun(run.id)).status).toMatchObject({
      kind: 'waiting',
      reason: 'checks_retry',
    });
    await h.api('POST', `/api/runs/${run.id}/stop`, {});
    await new Promise((r) => setTimeout(r, 800));
    expect(await count(run.id, 'merged_to_main')).toBe(0);
    expect(statusOf(ticket.id)).toBe('review');
  }, 30_000);

  it('are made at once after a restart of core, and not for a task a person stopped', async () => {
    delays(h.t.tickets, [60_000]);
    const { ticket, run, token } = await finishedTask();
    runnerAway(2);
    await h.hook(run.id, 'Stop', token);
    await expect.poll(() => typesOf(run.id), { timeout: 20_000 }).toContain(RETRY);
    h.t.tickets.dispose();
    const restarted = () => new TicketService(h.t.db, h.t.runs, h.t.scheduler, { pipelineSettleMs: 0 });
    const cancelled = (at: Date | null) =>
      h.t.db.update(runs).set({ cancelledAt: at }).where(eq(runs.id, run.id)).run();
    const { getSetting, setSetting } = await import('./db/index.js');
    const { PENDING_PIPELINES_KEY } = await import('./runs/attention.js');
    const marks = getSetting(h.t.db, PENDING_PIPELINES_KEY);

    cancelled(new Date());
    const first = restarted();
    await first.resumeChains();
    await new Promise((r) => setTimeout(r, 500));
    expect(statusOf(ticket.id)).toBe('review');
    first.dispose();

    cancelled(null);
    setCommandExecutor(localCommandExecutor);
    setSetting(h.t.db, PENDING_PIPELINES_KEY, marks);
    const second = restarted();
    await second.resumeChains();
    await expect.poll(() => statusOf(ticket.id), { timeout: 20_000 }).toBe('done');
    second.dispose();
  }, 30_000);
});

describe('signing in again', () => {
  let home: string;
  const signIn = (token: string) => {
    mkdirSync(path.join(home, '.claude'), { recursive: true });
    writeFileSync(
      path.join(home, '.claude/.credentials.json'),
      JSON.stringify({ claudeAiOauth: { accessToken: token, refreshToken: `r-${token}` } }),
    );
  };
  const EXPIRED = { error: 'authentication_failed', error_details: 'OAuth token has expired. Run /login' };
  /** The failure and the new sign-in never share a millisecond. */
  const later = () => new Promise((r) => setTimeout(r, 5));

  beforeEach(async () => {
    home = mkdtempSync(path.join(tmpdir(), 'home-'));
    vi.stubEnv('EMBERLINE_RUNNER_HOME', home);
    signIn('old');
    await h.t.scheduler.tick();
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  it('a task that stopped on an expired sign-in goes on, in a new session', async () => {
    const project = await h.gitProject();
    const { run, token } = await working(project.id);
    await h.hook(run.id, 'StopFailure', token, EXPIRED);
    expect(h.t.runs.attentionOf(h.t.runs.getRun(run.id)).status).toMatchObject({ cause: 'sign_in' });
    await h.t.scheduler.tick();
    expect(h.t.runs.getRun(run.id).state).toBe('waiting_input');
    await later();
    rmSync(path.join(h.t.dir, `args-${run.id}`));
    signIn('new');
    await h.t.scheduler.tick();
    expect(await h.waitFile(`args-${run.id}`)).toContain(CUT_OFF_PROMPT);
    expect(h.t.runs.getRun(run.id).terminalId).not.toBe(run.terminalId);
    expect(await typesOf(run.id)).toContain('sign_in_restored');
  });

  it('not one a person stopped, closed, or that failed for another reason', async () => {
    await h.api('PATCH', '/api/scheduler', { maxConcurrentRuns: 5 });
    const project = await h.gitProject();
    const stopped = await working(project.id);
    await h.hook(stopped.run.id, 'StopFailure', stopped.token, EXPIRED);
    h.t.db.update(runs).set({ cancelledAt: new Date() }).where(eq(runs.id, stopped.run.id)).run();
    const other = await working(project.id);
    await h.hook(other.run.id, 'StopFailure', other.token, { error: 'prompt is too long' });
    const closed = await working(project.id);
    await h.hook(closed.run.id, 'StopFailure', closed.token, EXPIRED);
    h.t.db
      .update(runs)
      .set({ resolvedAt: new Date(Date.now() + 1), resolution: 'dismissed' })
      .where(eq(runs.id, closed.run.id))
      .run();
    await later();
    signIn('new');
    await h.t.scheduler.tick();
    for (const { run } of [stopped, other, closed])
      expect(await typesOf(run.id)).not.toContain('sign_in_restored');
  });

  it('not one that had stopped in a backup that was restored since', async () => {
    const project = await h.gitProject();
    const { run, token } = await working(project.id);
    await h.hook(run.id, 'StopFailure', token, EXPIRED);
    await later();
    const { setSetting } = await import('./db/index.js');
    setSetting(h.t.db, LAST_RESTORE_KEY, { at: new Date().toISOString() });
    signIn('new');
    await h.t.scheduler.tick();
    expect(await typesOf(run.id)).not.toContain('sign_in_restored');
  });

  it('a sign-in that does not change starts nothing, whatever else its CLI writes', async () => {
    const project = await h.gitProject();
    const { run, token } = await working(project.id);
    await h.hook(run.id, 'StopFailure', token, EXPIRED);
    await later();
    const file = path.join(home, '.claude/.credentials.json');
    const same = JSON.parse(readFileSync(file, 'utf8')) as { claudeAiOauth: object };
    writeFileSync(file, JSON.stringify({ claudeAiOauth: { ...same.claudeAiOauth, scopes: ['x'] } }));
    await h.t.scheduler.tick();
    expect(await typesOf(run.id)).not.toContain('sign_in_restored');
  });

  it('an API key does not carry on work that ran on a login', async () => {
    const project = await h.gitProject();
    const { run, token } = await working(project.id);
    await h.hook(run.id, 'StopFailure', token, EXPIRED);
    await later();
    await h.api('PATCH', '/api/factory/settings', { anthropicApiKey: 'sk-ant-test-0000000000' });
    await h.t.scheduler.tick();
    expect(await typesOf(run.id)).not.toContain('sign_in_restored');
  });

  it('the queue that paused for it goes on, unless a person switched it since', async () => {
    const signedOut = async (name: string) => {
      const project = await h.gitProject(name);
      const file = path.join(h.t.dir, 'signed-out.sh');
      writeFileSync(file, '#!/bin/sh\necho "Not logged in. Please run /login"\nexit 1\n', { mode: 0o755 });
      const living = h.t.config.claudeCommand;
      h.t.config.claudeCommand = file;
      await h.api('POST', `/api/projects/${project.id}/tickets`, { title: 'A', status: 'ready' });
      await h.t.tickets.switchAutoStart(project.id, true);
      await expect
        .poll(
          async () => {
            await h.t.runs.reconcile();
            return h.t.tickets.isAutoChainActive(project.id);
          },
          { timeout: 10_000 },
        )
        .toBe(false);
      h.t.config.claudeCommand = living;
      return project;
    };
    const waits = await signedOut('Waits');
    const off = await signedOut('Off');
    await h.t.tickets.switchAutoStart(off.id, false);
    await later();
    signIn('new');
    await h.t.scheduler.tick();
    expect(h.t.tickets.autoStart(waits.id).enabled).toBe(true);
    expect(h.t.tickets.autoStart(off.id).enabled).toBe(false);
    const [run] = h.t.runs.list().filter((r) => r.projectId === waits.id);
    expect(await typesOf(run!.id)).toEqual(
      expect.arrayContaining(['factory_chain_paused', 'factory_chain_resumed', 'sign_in_restored']),
    );
  }, 30_000);
});
