import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import type { AgentId, Run, RunTimeline, Ticket, TwoAgentsComparison } from '@emberline/protocol';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runs } from '../db/schema.js';
import { BRANCH_NOTE } from '../runs/branching.js';
import { successorPrompt } from '../runs/handoff.js';
import { withRouteTag } from '../runs/route.js';
import { COMPLETION_NUDGE } from './service.js';
import { type AgentHarness, startAgentHarness, wgit, writeStandIn } from '../test-agent-harness.js';

let h: AgentHarness;
let project: { id: string; path: string };
let projectsDir: string;

/** Stands in for the CLI: publishes the run's token, and what it was started with. */
function recordingStandIn(dir: string, name: string): string {
  const file = writeStandIn(dir, { name });
  const args = `for a in "$@"; do printf '%s\\0' "$a"; done > "${dir}/.args-$EMBERLINE_RUN_ID" && mv "${dir}/.args-$EMBERLINE_RUN_ID" "${dir}/args-$EMBERLINE_RUN_ID"`;
  writeFileSync(file, readFileSync(file, 'utf8').replace('#!/bin/sh\n', `#!/bin/sh\n${args}\n`));
  return file;
}

beforeEach(async () => {
  h = await startAgentHarness();
  h.t.config.claudeCommand = recordingStandIn(h.t.dir, 'claude.sh');
  process.env.EMBERLINE_CODEX_COMMAND = recordingStandIn(h.t.dir, 'codex.sh');
  // Claude's own folder, closed to every other agent.
  process.env.EMBERLINE_TOOLS_DIR = path.join(h.t.dir, 'tools');
  projectsDir = path.join(h.t.dir, 'tools/signins/claude/.claude/projects');
  mkdirSync(projectsDir, { recursive: true });
  await h.api('PATCH', '/api/factory/settings', { enabledProviders: ['claude', 'codex'] });
  project = await h.gitProject();
  writeFileSync(path.join(project.path, 'app.txt'), 'start\n');
  writeFileSync(path.join(project.path, '.gitignore'), 'ignored\n');
  wgit(project.path, 'add', '.');
  wgit(project.path, 'commit', '-qm', 'app');
});
afterEach(async () => {
  delete process.env.EMBERLINE_CODEX_COMMAND;
  delete process.env.EMBERLINE_TOOLS_DIR;
  await h.close();
});

const row = (id: string) => h.t.db.select().from(runs).where(eq(runs.id, id)).get()!;
const get = (id: string) => h.t.runs.getRun(id);
const argsOf = async (id: string) => (await h.waitFile(`args-${id}`)).split('\0').slice(0, -1);
const timeline = async (id: string) => (await h.api('GET', `/api/runs/${id}/timeline`)).json() as RunTimeline;
const branch = (id: string, point: unknown, prompt = 'Use SQLite instead') =>
  h.api('POST', `/api/runs/${id}/branch`, { point, prompt });
const read = (run: Run, file: string) => readFileSync(path.join(run.worktreePath, file), 'utf8');
const logOf = (run: Run) =>
  path.join(projectsDir, run.worktreePath.replace(/[^a-zA-Z0-9]/g, '-'), `s-${run.id}.jsonl`);

async function started(agent: AgentId): Promise<{ ticket: Ticket; run: Run }> {
  const body = { title: 'Login page', body: withRouteTag('Build it', { agent, model: 'auto' }) };
  const ticket = (await h.api('POST', `/api/projects/${project.id}/tickets`, body)).json() as Ticket;
  const start = await h.api('POST', `/api/tickets/${ticket.id}/start`, { permissionMode: 'auto' });
  expect(start.statusCode, start.body).toBe(201);
  return { ticket, run: (start.json() as { run: Run }).run };
}

/** One message and the agent's answer to it, which `work` comes before; Claude also writes its log. */
async function turn(run: Run, prompt: string, answer: string, work: () => void): Promise<void> {
  const token = await h.waitFile(`token-${run.id}`);
  const log = logOf(run);
  const claude = run.agent === 'claude';
  const payload = { session_id: `s-${run.id}`, ...(claude ? { transcript_path: log } : {}) };
  const write = (type: string, message: object, extra: object = {}) => {
    if (!claude) return;
    mkdirSync(path.dirname(log), { recursive: true });
    const uuid = `${type}-${prompt}-${answer}-${JSON.stringify(message).length}`;
    const entry = { type, uuid, parentUuid: null, sessionId: `s-${run.id}`, cwd: run.worktreePath, ...extra };
    appendFileSync(log, `${JSON.stringify({ ...entry, timestamp: new Date().toISOString(), message })}\n`);
  };
  await h.hook(run.id, 'UserPromptSubmit', token, {
    ...payload,
    // The wrapper of a CLI without hooks of its own says only that the task started.
    prompt: claude || prompt !== 'Build it' ? prompt : 'started',
  });
  write('user', { role: 'user', content: prompt });
  work();
  const file = path.join(run.worktreePath, 'app.txt');
  write('assistant', {
    role: 'assistant',
    content: [
      { type: 'thinking', thinking: `I look at ${file}`, signature: 'signed' },
      { type: 'tool_use', id: `t-${answer}`, name: 'Edit', input: { file_path: file } },
    ],
  });
  write('user', {
    role: 'user',
    content: [{ type: 'tool_result', tool_use_id: `t-${answer}`, content: 'ok' }],
  });
  write('assistant', {
    id: `msg-${answer}`,
    role: 'assistant',
    stop_reason: 'end_turn',
    usage: { input_tokens: 10, cache_read_input_tokens: 1_000, output_tokens: 5 },
    content: [{ type: 'text', text: answer }],
  });
  await h.hook(run.id, 'Stop', token, { ...payload, last_assistant_message: answer });
  await new Promise((resolve) => setTimeout(resolve, 5));
}

/** Three answers: a file, then a commit, then another file, one of them ignored by git. */
async function threeTurns(agent: AgentId): Promise<{ ticket: Ticket; run: Run }> {
  const { ticket, run } = await started(agent);
  const at = (file: string) => path.join(run.worktreePath, file);
  await turn(run, 'Build it', 'First done', () => {
    writeFileSync(at('app.txt'), 'one\n');
    writeFileSync(at('new.txt'), 'new\n');
    writeFileSync(at('ignored'), 'x\n');
  });
  await turn(run, 'Now commit', 'Second done', () => {
    wgit(run.worktreePath, 'add', '.');
    wgit(run.worktreePath, 'commit', '-qm', 'one');
    writeFileSync(at('app.txt'), 'two\n');
  });
  await turn(run, 'Use Postgres', 'Third done', () => {
    rmSync(at('new.txt'));
    writeFileSync(at('app.txt'), 'three\n');
  });
  return { ticket, run: get(run.id) };
}

describe('branching a run', () => {
  it('goes on in the conversation and with the files of an earlier answer', async () => {
    const { ticket, run } = await threeTurns('claude');
    const before = readFileSync(logOf(run), 'utf8');
    const { turns, branch: kind } = await timeline(run.id);
    expect(kind).toBe('conversation');
    expect(turns.map((t) => [t.answer, typeof t.point, t.contextTokens])).toEqual([
      ['First done', 'number', 1_015],
      ['Second done', 'number', 1_015],
      ['Third done', 'number', 1_015],
    ]);

    const response = await branch(run.id, turns[0]!.point);
    expect(response.statusCode, response.body).toBe(201);
    const made = response.json() as Run;
    expect(made).toMatchObject({ ticketId: ticket.id, contender: 'b', agent: 'claude', title: run.title });
    expect(made.branch).not.toBe(run.branch);
    expect([read(made, 'app.txt'), read(made, 'new.txt')]).toEqual(['one\n', 'new\n']);
    expect(existsSync(path.join(made.worktreePath, 'ignored'))).toBe(false);
    // As they were: not committed, nothing staged, on the commit of that time.
    expect(wgit(made.worktreePath, 'status', '--short').split('\n')).toEqual(['M app.txt', '?? new.txt']);
    expect(wgit(made.worktreePath, 'rev-parse', 'HEAD')).toBe(wgit(project.path, 'rev-parse', 'HEAD'));

    const args = await argsOf(made.id);
    const session = args[args.indexOf('--resume') + 1]!;
    expect(session).not.toBe(row(run.id).agentSessionId);
    expect(args.at(-1)).toBe(`Use SQLite instead\n\n${BRANCH_NOTE}`);
    const log = row(made.id).transcriptPath!;
    expect(log).toBe(
      path.join(projectsDir, made.worktreePath.replace(/[^a-zA-Z0-9]/g, '-'), `${session}.jsonl`),
    );
    const copy = readFileSync(log, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    expect(copy).toHaveLength(4);
    expect(copy.every((e) => e.sessionId === session && e.cwd === made.worktreePath)).toBe(true);
    expect(copy[1].message.content[1].input.file_path).toBe(path.join(made.worktreePath, 'app.txt'));
    // Signed by the provider, which refuses a changed one.
    expect(copy[1].message.content[0].thinking).toBe(`I look at ${path.join(run.worktreePath, 'app.txt')}`);

    // The original is as it was, and both wait for a person's choice.
    expect(readFileSync(logOf(run), 'utf8')).toBe(before);
    expect(read(run, 'app.txt')).toBe('three\n');
    expect(get(run.id).contender).toBe('a');
    const { results } = (
      await h.api('GET', `/api/tickets/${ticket.id}/two-agents`)
    ).json() as TwoAgentsComparison;
    expect(results.map((r) => r.branch)).toEqual([
      { prompt: 'Now commit' },
      { prompt: 'Use SQLite instead' },
    ]);
    // What it copied is not its own use, and it cannot be branched again before the choice.
    expect(h.t.runs.getTelemetry(made.id).cachedTokens).toBe(0);
    const again = await timeline(run.id);
    expect(again.turns.every((t) => t.point === null)).toBe(true);
    expect((await branch(run.id, turns[1]!.point)).json()).toMatchObject({ error: 'compare_open' });
  });

  it('starts from a later commit with what was not committed then', async () => {
    const { run } = await threeTurns('claude');
    const { turns } = await timeline(run.id);
    const made = (await branch(run.id, turns[1]!.point)).json() as Run;
    expect([read(made, 'app.txt'), read(made, 'new.txt')]).toEqual(['two\n', 'new\n']);
    expect(wgit(made.worktreePath, 'log', '-1', '--format=%s')).toBe('one');
    expect(wgit(made.worktreePath, 'status', '--short')).toBe('M app.txt');
  });

  it('gives an agent that cannot go back the files and a summary', async () => {
    const { run } = await threeTurns('codex');
    const { turns, branch: kind } = await timeline(run.id);
    expect(kind).toBe('summary');
    expect(turns.map((t) => typeof t.point)).toEqual(['number', 'number', 'number']);
    const response = await branch(run.id, turns[1]!.point);
    expect(response.statusCode, response.body).toBe(201);
    const made = response.json() as Run;
    expect([read(made, 'app.txt'), read(made, 'new.txt')]).toEqual(['two\n', 'new\n']);
    const { prompt, agentSessionId } = row(made.id);
    expect(agentSessionId).toBeNull();
    expect(prompt.startsWith('Use SQLite instead\n\n## Where this branch starts\n')).toBe(true);
    for (const told of [
      'Login page\n\nBuild it',
      'First done',
      'The person: Now commit',
      'Second done',
      'app.txt',
    ])
      expect(prompt).toContain(told);
    for (const later of ['Use Postgres', 'Third done']) expect(prompt).not.toContain(later);
  });

  it('branches an agent whose command line does not say what it answered', async () => {
    const { run } = await started('codex');
    const token = await h.waitFile(`token-${run.id}`);
    await h.hook(run.id, 'UserPromptSubmit', token, { prompt: 'started' });
    writeFileSync(path.join(run.worktreePath, 'app.txt'), 'one\n');
    await h.hook(run.id, 'Stop', token, {});
    await expect
      .poll(async () => (await timeline(run.id)).turns.map((t) => typeof t.point))
      .toEqual(['number']);
    const { turns } = await timeline(run.id);
    const made = (await branch(run.id, turns[0]!.point)).json() as Run;
    expect(read(made, 'app.txt')).toBe('one\n');
  });

  it("shows the person's next message beside the branch, not Emberline's reminder", async () => {
    const { ticket, run } = await started('claude');
    await turn(run, 'Build it', 'First done', () => undefined);
    await turn(run, COMPLETION_NUDGE, 'Not finished yet', () => undefined);
    await turn(run, 'Use Postgres', 'Second done', () => undefined);
    const { turns } = await timeline(run.id);
    expect((await branch(run.id, turns[0]!.point)).statusCode).toBe(201);
    const { results } = (
      await h.api('GET', `/api/tickets/${ticket.id}/two-agents`)
    ).json() as TwoAgentsComparison;
    expect(results.map((r) => r.branch?.prompt)).toEqual(['Use Postgres', 'Use SQLite instead']);
  });

  it("tells a restarted agent's branch what the person wrote, not what Emberline added around it", async () => {
    const { ticket, run } = await started('codex');
    await turn(run, 'Build it', 'First done', () => undefined);
    const respawned = (extra: string) =>
      h.t.runs.note(run.id, 'respawning', {
        text: successorPrompt(
          {
            from: { agent: 'codex', model: null },
            sameAgent: true,
            reason: 'the session ended',
            ticket: { key: ticket.key, title: ticket.title, body: 'Build it. '.repeat(400) },
            originalPrompt: '',
            finalMessage: null,
            gitStatus: '',
            diffStat: '',
            recentTools: [],
          },
          extra,
        ),
      });
    respawned('Use Postgres');
    await turn(run, 'started', 'Second done', () => undefined);
    respawned('Add a logo');
    await turn(run, 'started', 'Third done', () => undefined);
    const { turns } = await timeline(run.id);
    expect(turns.map((t) => t.answer)).toEqual(['First done', 'Second done', 'Third done']);
    const made = (await branch(run.id, turns[1]!.point)).json() as Run;
    expect(row(made.id).prompt).toContain('The person: Use Postgres\n');
    const { results } = (
      await h.api('GET', `/api/tickets/${ticket.id}/two-agents`)
    ).json() as TwoAgentsComparison;
    expect(results.map((r) => r.branch?.prompt)).toEqual(['Add a logo', 'Use SQLite instead']);
  });

  it('keeps the branch: the original goes, and only then can it be branched again', async () => {
    const { ticket, run } = await threeTurns('claude');
    const { turns } = await timeline(run.id);
    const made = (await branch(run.id, turns[0]!.point)).json() as Run;
    const kept = await h.api('POST', `/api/tickets/${ticket.id}/two-agents/keep`, { runId: made.id });
    expect(kept.statusCode, kept.body).toBe(200);
    expect(get(made.id)).toMatchObject({ contender: null, ticketId: ticket.id });
    expect(get(run.id).ticketId).toBeNull();
    await expect.poll(() => existsSync(run.worktreePath), { timeout: 10_000 }).toBe(false);
    expect((await branch(run.id, turns[0]!.point)).json()).toMatchObject({ error: 'branch_unsuited' });
  });

  it('leaves the run alone when its conversation is gone', async () => {
    const { ticket, run } = await threeTurns('claude');
    const { turns } = await timeline(run.id);
    const worktrees = readdirSync(path.dirname(run.worktreePath));
    writeFileSync(logOf(run), `${JSON.stringify({ type: 'user', uuid: 'x' })}\n`);
    expect((await timeline(run.id)).turns.every((t) => t.point === null)).toBe(true);
    // The page still showed the button.
    const points = h.t.runs.points.of(run.id);
    expect(points.map((p) => p.id)).toEqual(turns.map((t) => t.point));
    expect((await branch(run.id, points[0]!.id)).statusCode).toBe(409);
    expect(get(run.id).contender).toBeNull();
    expect(readdirSync(path.dirname(run.worktreePath))).toEqual(worktrees);
    expect(h.t.runs.list().filter((r) => r.ticketId === ticket.id)).toHaveLength(1);
  });

  it('offers no branch of a merged run or a run without a task', async () => {
    const { run } = await threeTurns('claude');
    h.t.runs.note(run.id, 'merged_by_person', {});
    expect((await timeline(run.id)).turns.every((t) => t.point === null)).toBe(true);
    expect((await branch(run.id, h.t.runs.points.of(run.id)[0]!.id)).json()).toMatchObject({
      error: 'branch_unsuited',
    });
    const free = (
      await h.api('POST', '/api/runs', { projectId: project.id, prompt: 'x', permissionMode: 'auto' })
    ).json() as Run;
    await turn(free, 'x', 'Done', () => undefined);
    expect((await timeline(free.id)).turns.every((t) => t.point === null)).toBe(true);
  });

  it('removes the saved files with the run', async () => {
    const { run } = await threeTurns('claude');
    const refs = () => wgit(project.path, 'for-each-ref', '--format=%(refname)', 'refs/emberline/points');
    expect(refs()).toBe(`refs/emberline/points/${run.id}`);
    await h.api('POST', `/api/runs/${run.id}/stop`, {});
    await expect.poll(() => get(run.id).endedAt, { timeout: 10_000 }).not.toBeNull();
    expect((await h.api('DELETE', `/api/runs/${run.id}`)).statusCode).toBe(200);
    expect(refs()).toBe('');
  });
});
