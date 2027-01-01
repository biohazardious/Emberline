import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { codexSessions } from './claude-usage.js';
import { StepWatch } from './step-watch.js';

const START = Date.now();
let home: string;
let now: number;
let watch: StepWatch;

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'steps-'));
  now = START;
  watch = new StepWatch(home, () => now);
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

function append(rel: string, ...lines: object[]): string {
  const file = path.join(home, rel);
  mkdirSync(path.dirname(file), { recursive: true });
  appendFileSync(file, lines.map((line) => `${JSON.stringify(line)}\n`).join(''));
  return file;
}
const run = (agent: string, transcriptPath: string | null = null) => ({
  id: 'r1',
  agent,
  model: null,
  worktreePath: '/w/r1',
  transcriptPath,
  createdAt: new Date(START),
  endedAt: null,
});

describe('Claude Code', () => {
  const LOG = '.claude/projects/p/s.jsonl';
  const says = (id: string, input_tokens: number, ...calls: [string, string][]) => ({
    type: 'assistant',
    timestamp: new Date(now).toISOString(),
    message: {
      id,
      content: calls.map(([callId, name]) => ({ type: 'tool_use', id: callId, name })),
      usage: { input_tokens, output_tokens: 10 },
    },
  });
  const ended = (tool_use_id: string) => ({
    type: 'user',
    message: { content: [{ type: 'tool_result', tool_use_id }] },
  });
  const look = () => watch.look(run('claude', path.join(home, LOG)));

  it('is between two steps once every command of the last one has ended', async () => {
    expect(await look()).toBeNull();
    // One answer, logged block by block.
    append(LOG, says('m1', 90, ['a', 'Bash']), says('m1', 90, ['b', 'Edit']));
    expect(await look()).toEqual({ steps: 1, nextTokens: 100, between: false });
    append(LOG, ended('a'));
    expect(await look()).toMatchObject({ between: false });
    append(LOG, ended('b'));
    expect(await look()).toMatchObject({ steps: 1, between: true });
  });

  it('leaves the last word of a turn alone, and what follows a task that is reported finished', async () => {
    append(LOG, says('m1', 90, ['a', 'Bash']), ended('a'), says('m2', 190));
    expect(await look()).toEqual({ steps: 2, nextTokens: 200, between: false });
    append(LOG, says('m3', 190, ['c', 'mcp__emberline__ticket_complete']), ended('c'));
    expect(await look()).toMatchObject({ between: false });
  });

  it('does not wait for a command that was cut off before', async () => {
    append(LOG, says('m1', 90, ['a', 'Bash']), says('m2', 90, ['b', 'Bash']), ended('b'));
    expect(await look()).toMatchObject({ between: true });
  });

  it('counts the subagents at work, and waits for their commands', async () => {
    const sub = (n: number) => `.claude/projects/p/s/subagents/agent-${n}.jsonl`;
    append(LOG, says('m1', 90, ['a', 'Agent'], ['b', 'Agent']));
    append(sub(1), says('s1', 190, ['x', 'Bash']));
    append(sub(2), says('s2', 290, ['y', 'Bash']), ended('y'));
    expect(await look()).toEqual({ steps: 3, nextTokens: 500, between: false });
    append(sub(1), ended('x'));
    expect(await look()).toMatchObject({ between: true });
    // One that has finished takes nothing any more.
    append(sub(2), says('s3', 290));
    expect(await look()).toEqual({ steps: 4, nextTokens: 200, between: true });
  });

  it('waits for the rest of a line, and starts over with a new log', async () => {
    const line = JSON.stringify(says('m1', 90, ['a', 'Bash']));
    const file = append(LOG);
    appendFileSync(file, line.slice(0, 40));
    expect(await look()).toBeNull();
    appendFileSync(file, `${line.slice(40)}\n`);
    expect(await look()).toMatchObject({ steps: 1 });
    writeFileSync(file, '');
    expect(await look()).toBeNull();
  });
});

describe('Codex', () => {
  const day = (at: number) => new Date(at).toISOString().slice(0, 10).replaceAll('-', '/');
  const session = (n: number, cwd = '/w/r1') => {
    const file = `.codex/sessions/${day(START)}/rollout-${n}.jsonl`;
    append(file, { type: 'session_meta', timestamp: new Date(now).toISOString(), payload: { cwd } });
    return file;
  };
  const item = (type: string, call_id: string) => ({ type: 'response_item', payload: { type, call_id } });
  const tokens = (input_tokens: number) => ({
    type: 'event_msg',
    timestamp: new Date(now).toISOString(),
    payload: { type: 'token_count', info: { total_token_usage: { input_tokens, output_tokens: 0 } } },
  });
  const look = () => {
    now += 3_000;
    return watch.look(run('codex'));
  };

  it('finds the session of the run, and the gap after its commands', async () => {
    append(session(1, '/w/other'), tokens(900));
    expect(await look()).toBeNull();
    const file = session(2);
    append(file, item('function_call', 'a'), item('custom_tool_call', 'b'));
    append(file, item('function_call_output', 'a'), tokens(100));
    expect(await look()).toEqual({ steps: 1, nextTokens: 100, between: false });
    append(file, item('custom_tool_call_output', 'b'));
    expect(await look()).toMatchObject({ between: true });
    append(file, item('function_call', 'c'), item('function_call_output', 'c'), tokens(250));
    expect(await look()).toEqual({ steps: 2, nextTokens: 150, between: true });
    // Its last word.
    append(file, tokens(400));
    expect(await look()).toMatchObject({ steps: 3, between: false });
  });

  it('leaves the folders of the days before the run alone', async () => {
    const DAY = 24 * 60 * 60_000;
    const at = [0, 1, 3, 400].map((days) => `.codex/sessions/${day(START - days * DAY)}/rollout-1.jsonl`);
    for (const file of at) append(file, {});
    expect((await codexSessions(home, START)).sort()).toEqual(at.slice(0, 2).sort());
    expect(await codexSessions(home)).toHaveLength(4);
  });
});

describe('OpenCode', () => {
  const LOG = '.claude/projects/emberline-opencode/r1.jsonl';
  const step = (input: number, ...tools: string[]) => [
    { type: 'step_start', timestamp: now },
    ...tools.map((tool) => ({ type: 'tool_use', part: { tool } })),
    { type: 'step_finish', timestamp: now, part: { tokens: { input, output: 0 } } },
  ];
  const look = () => watch.look(run('opencode', path.join(home, LOG)));

  it('is between two steps just after one ended, as a running command is not logged', async () => {
    append(LOG, { type: 'prompt', timestamp: now }, ...step(100, 'shell'));
    expect(await look()).toEqual({ steps: 1, nextTokens: 100, between: true });
    now += 2_000;
    expect(await look()).toMatchObject({ between: false });
    append(LOG, ...step(200));
    expect(await look()).toMatchObject({ steps: 2, between: false });
    append(LOG, ...step(300, 'shell'), { type: 'prompt', timestamp: now });
    expect(await look()).toMatchObject({ steps: 3, between: false });
  });
});

it('knows no steps of the other agents', async () => {
  expect(await watch.look(run('antigravity'))).toBeNull();
});
