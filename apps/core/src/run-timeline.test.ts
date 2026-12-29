import { claudeTimeline, COMPLETION_INSTRUCTION } from '@emberline/adapter-claude';
import { decorateWithPersona } from '@emberline/adapter-sdk';
import { GROUP_GUIDANCE_HEADING, GROUP_GUIDANCE_INTRO } from '@emberline/protocol';
import { appendFileSync, mkdirSync, mkdtempSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DOCKER_PROMPT_PARAGRAPH } from './docker/engine.js';
import { TARGET_SYSTEM_PROMPT } from './factory/target-system.js';
import { writingInstruction } from './i18n.js';
import { presentTurns, SessionLogs, stoppedAt, timelineFromHooks } from './runs/timeline.js';
import { maskSecrets } from './secrets/patterns.js';
import { rmTemp } from './test-rm.js';

let dir: string;
let root: string;
let file: string;
const line = (type: string, content: unknown) =>
  `${JSON.stringify({ type, timestamp: '2026-12-01T10:00:00Z', message: { role: type, content } })}\n`;
const options = { clean: (text: string) => maskSecrets(text), secretsKey: '' };

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'timeline-'));
  root = path.join(dir, 'projects');
  mkdirSync(path.join(root, 'proj'), { recursive: true });
  file = path.join(root, 'proj', 'a.jsonl');
});
afterEach(() => rmTemp(dir));

const prompts = async (logs: SessionLogs, name = file) => {
  const read = await logs.read(name, claudeTimeline, options);
  return 'problem' in read ? read.problem : read.turns.map((turn) => turn.prompt);
};

describe('session logs', () => {
  it('reads on from where it stopped, also inside a line and a character', async () => {
    const logs = new SessionLogs(root);
    writeFileSync(file, line('user', 'one'));
    expect(await prompts(logs)).toEqual(['one']);
    const next = Buffer.from(line('user', 'zwei ü'));
    const cut = next.indexOf(Buffer.from('ü')) + 1;
    appendFileSync(file, next.subarray(0, cut));
    expect(await prompts(logs)).toEqual(['one']);
    appendFileSync(file, next.subarray(cut));
    expect(await Promise.all([prompts(logs), prompts(logs)])).toEqual([
      ['one', 'zwei ü'],
      ['one', 'zwei ü'],
    ]);
    // Written anew: read from the start.
    writeFileSync(file, line('user', 'x'));
    expect(await prompts(logs)).toEqual(['x']);
  });

  it('drops a line that is too long and reads the next', async () => {
    writeFileSync(file, `${'x'.repeat(5 * 1024 * 1024)}\n${line('user', 'after')}`);
    expect(await prompts(new SessionLogs(root))).toEqual(['after']);
  });

  it('refuses paths and links outside the root, and says what is wrong with the rest', async () => {
    const logs = new SessionLogs(root);
    const outside = path.join(dir, 'outside.jsonl');
    writeFileSync(outside, line('user', 'secret'));
    symlinkSync(outside, path.join(root, 'proj', 'link.jsonl'));
    expect(await prompts(logs, outside)).toBe('failed');
    expect(await prompts(logs, path.join(root, 'proj', 'link.jsonl'))).toBe('failed');
    expect(await prompts(logs, path.join(root, 'proj', 'none.jsonl'))).toBe('missing');
    writeFileSync(file, '');
    truncateSync(file, 65 * 1024 * 1024);
    expect(await prompts(logs)).toBe('too_large');
  });
});

describe('a timeline from hooks', () => {
  const event = (type: string, payload: object = {}, id = 0) => ({
    id,
    at: new Date('2026-12-01T10:00:00Z'),
    type,
    payload,
  });

  it('tells a wrapped CLI’s run without inventing steps', () => {
    const { turns } = timelineFromHooks({ agent: 'codex', prompt: 'Fix it' }, [
      event('launching'),
      event('UserPromptSubmit', { prompt: 'started' }),
      event('PreToolUse', { tool_name: 'codex', message: 'Executing codex CLI task' }),
      event('PreToolUse', { tool_name: 'Edit', message: 'Worktree updated: M src/a.ts' }, 7),
      event('PostToolUse', { tool_name: 'Edit' }),
      event('StopFailure', { error: 'cli_exit', message: 'codex exited with code 2' }),
      event('respawning', { text: 'Try again' }),
      event('resumed'),
      event('UserPromptSubmit', { prompt: 'started' }),
      event('Stop'),
    ]);
    expect(turns).toMatchObject([
      {
        prompt: 'Fix it',
        steps: [{ kind: 'edit', text: 'M src/a.ts', state: 'ok' }],
        error: 'codex exited with code 2',
      },
      { prompt: 'Try again', steps: [], answer: null, error: null },
    ]);
    expect(turns).toHaveLength(2);
  });

  it('shows the steps of Codex with how each ended, and what it said between them', () => {
    const { turns } = timelineFromHooks({ agent: 'codex', prompt: 'Fix it' }, [
      event('launching'),
      event('AgentMessage', { message: 'I look first.' }),
      event('PreToolUse', { tool_name: 'Bash', message: 'Bash: cat a', tool_input_summary: 'cat a' }, 1),
      event('PostToolUse', {
        tool_name: 'Bash',
        message: 'Bash: cat a',
        tool_failed: true,
        tool_output: 'cat: a: No such file',
      }),
      event('PreToolUse', { tool_name: 'Edit', message: 'Edit: /w/b.txt' }, 2),
      event('PostToolUse', { tool_name: 'Edit', message: 'Edit: /w/b.txt' }),
      event('Stop', { last_assistant_message: 'Made b.txt.' }),
    ]);
    expect(turns).toHaveLength(1);
    expect(turns[0]).toMatchObject({
      steps: [
        { kind: 'note', text: 'I look first.' },
        { kind: 'command', text: 'cat a', state: 'failed', output: 'cat: a: No such file' },
        { kind: 'edit', text: '/w/b.txt', state: 'ok' },
      ],
      answer: 'Made b.txt.',
      files: ['/w/b.txt'],
    });
  });

  it('finishes the step a hook names when several run at once and the hooks arrive out of order', () => {
    const read = (type: string, file: string, id = 0) =>
      event(type, { tool_name: 'read_file', message: `read_file: {"Path":"${file}"}` }, id);
    const { turns } = timelineFromHooks({ agent: 'antigravity', prompt: 'Plan it' }, [
      event('launching'),
      read('PreToolUse', 'a.md', 1),
      read('PreToolUse', 'b.md', 2),
      read('PostToolUse', 'b.md'),
      read('PreToolUse', 'c.md', 3),
      read('PostToolUse', 'a.md'),
      read('PostToolUse', 'd.md'),
      read('PreToolUse', 'd.md', 4),
      read('PreToolUse', 'd.md', 5),
    ]);
    expect(turns[0]?.steps.map((step) => [step.text, step.state])).toEqual([
      ['a.md', 'ok'],
      ['b.md', 'ok'],
      ['c.md', 'running'],
      ['d.md', 'ok'],
      ['d.md', 'running'],
    ]);
  });

  it('makes one turn of a prompt and its hook, and one of a prompt typed in the terminal', () => {
    const { turns } = timelineFromHooks({ agent: 'claude', prompt: 'A' }, [
      event('launching'),
      event('UserPromptSubmit', { prompt: 'A' }),
      event('Stop', { last_assistant_message: 'Done.' }),
      event('UserPromptSubmit', { prompt: 'B' }),
      event('prompt_sent', { text: 'B' }),
      event('Stop', { last_assistant_message: 'Also done.' }),
      event('UserPromptSubmit', { prompt: 'typed' }),
    ]);
    expect(turns.map((t) => [t.prompt, t.answer])).toEqual([
      ['A', 'Done.'],
      ['B', 'Also done.'],
      ['typed', null],
    ]);
  });
});

it('shows the task as the person wrote it, without what Emberline adds for the agent', async () => {
  const persona = { roleTitle: 'Coder', systemPrompt: 'Write code.', rules: 'Be brief.' };
  const task = 'EL-1: Add a theme\n\nDark first.';
  const sent = `${decorateWithPersona(task, persona)}\n\n${writingInstruction('tr')}\n\n${TARGET_SYSTEM_PROMPT}\n\n${DOCKER_PROMPT_PARAGRAPH}\n\n${COMPLETION_INSTRUCTION}`;
  const shown = { worktree: null, stoppedAt: null };
  writeFileSync(file, line('user', sent));
  const read = await new SessionLogs(root).read(file, claudeTimeline, options);
  if ('problem' in read) throw new Error(read.problem);
  expect(presentTurns(read, shown).turns.map((t) => t.prompt)).toEqual([task]);
  // The CLI's hook repeats the whole text: still the one turn.
  const at = new Date('2026-12-01T10:00:00Z');
  const hooks = timelineFromHooks({ agent: 'claude', prompt: task }, [
    { id: 1, at, type: 'launching', payload: {} },
    { id: 2, at, type: 'UserPromptSubmit', payload: { prompt: `Setup failed.\n\n${sent}` } },
  ]);
  expect(hooks.turns.map((t) => t.prompt)).toEqual([task, `Setup failed.\n\n${task}`]);
});

it('knows its own prompt again when a group, an added SDK and a second Java tell the agent more', async () => {
  const persona = { roleTitle: 'Coder', systemPrompt: 'Write code.', rules: 'Be brief.' };
  const task = 'EL-1: Add a theme\n\nDark first.';
  const guidance = `${GROUP_GUIDANCE_HEADING}\n\n${GROUP_GUIDANCE_INTRO} Follow them.\n\n### AGENTS.md\n\nUse tabs.`;
  const sdks =
    'The owner added these SDKs to the runner.\n\nSeveral versions of Java are installed (21, 17).';
  const sent = [
    decorateWithPersona(task, persona),
    guidance,
    TARGET_SYSTEM_PROMPT,
    sdks,
    COMPLETION_INSTRUCTION,
  ];
  writeFileSync(file, line('user', sent.join('\n\n')));
  const read = await new SessionLogs(root).read(file, claudeTimeline, options);
  if ('problem' in read) throw new Error(read.problem);
  const shown = presentTurns(read, { worktree: null, stoppedAt: null }).turns;
  // The browser folds the guidance away by its heading.
  expect(shown.map((t) => t.prompt)).toEqual([`${task}\n\n${guidance}`]);
  const at = new Date('2026-12-01T10:00:00Z');
  const hooks = timelineFromHooks({ agent: 'claude', prompt: task }, [
    { id: 1, at, type: 'launching', payload: {} },
    { id: 2, at, type: 'UserPromptSubmit', payload: { prompt: sent.join('\n\n') } },
  ]);
  expect(hooks.turns.map((t) => t.prompt)).toEqual([task]);
});

it('ends the last turn when the agent finished, not when its session was closed later', () => {
  const at = (s: number) => new Date(Date.UTC(2026, 11, 1, 10, 0, s));
  const of = (state: string, changed: number, ended: number | null) =>
    stoppedAt({ state, stateChangedAt: at(changed), endedAt: ended === null ? null : at(ended) });
  expect(of('working', 1, null)).toBeNull();
  expect(of('done', 4, null)).toBe(at(4).toISOString());
  expect(of('done', 4, 50)).toBe(at(4).toISOString());
  // Its process ended first, or in the middle of a turn.
  expect(of('failed', 9, 8)).toBe(at(8).toISOString());
  expect(of('working', 1, 7)).toBe(at(7).toISOString());
});

it('presents paths relative to the worktree, closes a stopped turn and stays in size', async () => {
  const big = 'y'.repeat(19_000);
  for (let i = 0; i < 45; i++) {
    appendFileSync(file, line('user', big));
    appendFileSync(file, line('assistant', [{ type: 'text', text: big.repeat(2) }]));
  }
  appendFileSync(file, line('user', 'last'));
  const input = { file_path: '/w/r1/src/a.ts' };
  appendFileSync(file, line('assistant', [{ type: 'tool_use', id: 't', name: 'Edit', input }]));
  const read = await new SessionLogs(root).read(file, claudeTimeline, options);
  if ('problem' in read) throw new Error(read.problem);
  const shown = presentTurns(read, { worktree: '/w/r1', stoppedAt: '2026-12-01T11:00:00.000Z' });
  expect(shown.turns.at(-1)).toMatchObject({
    prompt: 'last',
    endedAt: '2026-12-01T11:00:00.000Z',
    steps: [{ text: 'src/a.ts', state: 'stopped' }],
    files: ['src/a.ts'],
  });
  expect(JSON.stringify(shown).length).toBeLessThan(1_700_000);
  expect(shown.turnsOmitted).toBe(46 - shown.turns.length);
  // The reader's own turns are not touched.
  expect(read.turns.at(-1)?.endedAt).toBeNull();
});

describe('maskSecrets', () => {
  it.each([
    ['token ghp_abcdefghijklmnopqrstuvwxyz012345 used', 'token [secret] used'],
    ['https://me:hunter2pass@git.example/o/r', 'https://me:[secret]@git.example/o/r'],
    ['DB_PASSWORD=correcthorse', 'DB_PASSWORD=[secret]'],
    ['"api_key": "abc123def456"', '"api_key": "[secret]"'],
    ['Authorization: Bearer abcdefghij0123456789', 'Authorization: Bearer [secret]'],
    ['-----BEGIN RSA PRIVATE KEY-----\nAAAA\n-----END RSA PRIVATE KEY-----\nrest', '[secret]\nrest'],
    ['the key is known-value-1', 'the key is [secret]'],
  ])('%s', (text, masked) => {
    expect(maskSecrets(text, ['known-value-1'])).toBe(masked);
  });

  it.each([
    'apiKey: process.env.API_KEY',
    'password: string',
    'const accessToken = readToken(request)',
    'mail me@example.com about @emberline/core: soon',
    'basic understanding of things',
  ])('leaves "%s" readable', (text) => {
    expect(maskSecrets(text)).toBe(text);
  });

  it('is fast on hostile text', () => {
    const start = performance.now();
    for (const unit of ['api_', 'a:', '-----BEGIN PRIVATE KEY-----', 'x://a:', 'bearer '])
      maskSecrets(unit.repeat(200_000 / unit.length));
    expect(performance.now() - start).toBeLessThan(2_000);
  });
});
