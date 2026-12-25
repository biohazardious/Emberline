import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const runner = path.resolve(import.meta.dirname, '../wrappers/emberline-codex.mjs');
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'codex-runner-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function script(name: string, lines: string[]): string {
  const file = path.join(dir, name);
  writeFileSync(file, `#!/bin/sh\n${lines.join('\n')}\n`);
  chmodSync(file, 0o755);
  return file;
}

/** Runs the script on a stand-in for Codex that prints `events`; resolves with what a person and Emberline get. */
function run(events: (object | string)[], exit = 0) {
  const out = path.join(dir, 'events');
  writeFileSync(out, `${events.map((e) => (typeof e === 'string' ? e : JSON.stringify(e))).join('\n')}\n`);
  const codex = script('codex', [`echo "$@" > "${dir}/args"`, `cat "${out}"`, `exit ${exit}`]);
  rmSync(path.join(dir, 'hooks'), { force: true });
  const hook = script('hook', [
    `sleep 0.0$(( $$ % 3 ))`,
    `printf '%s ' "$1" >> "${dir}/hooks"; cat >> "${dir}/hooks"; echo >> "${dir}/hooks"`,
  ]);
  const { stdout, status } = spawnSync(process.execPath, [runner, codex, 'exec', '--json', 'do it'], {
    encoding: 'utf8',
    env: { ...process.env, EMBERLINE_STEP_HOOK: hook },
  });
  const file = path.join(dir, 'hooks');
  const hooks = existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n') : [];
  return {
    stdout,
    status,
    args: readFileSync(path.join(dir, 'args'), 'utf8').trim(),
    hooks: hooks.map((line) => {
      const at = line.indexOf(' ');
      return [line.slice(0, at), JSON.parse(line.slice(at + 1))] as [string, Record<string, unknown>];
    }),
  };
}

const started = (item: object) => ({ type: 'item.started', item });
const completed = (item: object) => ({ type: 'item.completed', item });
const shell = (command: string, more: object) => ({ type: 'command_execution', command, ...more });

describe('what Codex does, as Emberline hears it', () => {
  // As `codex exec --json` 0.180.0 printed it.
  it('reports commands with their end, edits, and the words between them, in order', () => {
    const cat = { id: 'item_4', ...shell("/bin/bash -lc 'cat a.txt'", {}) };
    const missing = { id: 'item_5', ...shell("/bin/bash -lc 'cat missing.txt'", {}) };
    const edit = {
      id: 'item_7',
      type: 'file_change',
      changes: [
        { path: '/w/a.txt', kind: 'update' },
        { path: '/w/b.txt', kind: 'add' },
      ],
    };
    const { hooks, stdout, status, args } = run([
      { type: 'thread.started', thread_id: 't' },
      { type: 'turn.started' },
      completed({ id: 'item_0', type: 'agent_message', text: 'I’ll run the commands first.' }),
      started({ id: 'item_3', type: 'tool_call', tool: 'exec' }),
      started({ ...cat, aggregated_output: '', exit_code: null, status: 'in_progress' }),
      completed({ ...cat, aggregated_output: 'hello\n', exit_code: 0, status: 'completed' }),
      started({ ...missing, aggregated_output: '', exit_code: null, status: 'in_progress' }),
      completed({
        ...missing,
        aggregated_output: 'cat: missing.txt: No such file\n',
        exit_code: 1,
        status: 'failed',
      }),
      completed({ id: 'item_3', type: 'tool_call', tool: 'exec' }),
      started({ ...edit, status: 'in_progress' }),
      completed({ ...edit, status: 'completed' }),
      completed({ id: 'item_9', type: 'agent_message', text: 'Done.' }),
      { type: 'turn.completed', usage: { input_tokens: 58132, output_tokens: 235 } },
    ]);
    expect(status).toBe(0);
    expect(args).toBe('exec --json do it');
    expect(hooks).toEqual([
      ['AgentMessage', { message: 'I’ll run the commands first.' }],
      ['PreToolUse', { tool_name: 'Bash', message: 'Bash: cat a.txt', tool_input: { command: 'cat a.txt' } }],
      ['PostToolUse', { tool_name: 'Bash', message: 'Bash: cat a.txt', tool_output: 'hello' }],
      [
        'PreToolUse',
        { tool_name: 'Bash', message: 'Bash: cat missing.txt', tool_input: { command: 'cat missing.txt' } },
      ],
      [
        'PostToolUse',
        {
          tool_name: 'Bash',
          message: 'Bash: cat missing.txt',
          tool_failed: true,
          tool_output: 'cat: missing.txt: No such file',
        },
      ],
      ['PreToolUse', { tool_name: 'Edit', message: 'Edit: /w/a.txt' }],
      ['PreToolUse', { tool_name: 'Edit', message: 'Edit: /w/b.txt' }],
      ['PostToolUse', { tool_name: 'Edit', message: 'Edit: /w/a.txt' }],
      ['PostToolUse', { tool_name: 'Edit', message: 'Edit: /w/b.txt' }],
    ]);
    // The last words are the answer, which goes out with the end of the turn.
    expect(stdout).toContain('Done.');
    expect(stdout).toContain('exit code 1');
  });

  it('reads the command out of its shell, and leaves out what Emberline’s own servers report', () => {
    const about = (command: string) =>
      run([completed({ id: 'a', ...shell(command, { status: 'completed' }) })]).hooks[0]?.[1].message;
    expect(about(`/bin/bash -lc 'echo '\\''hi'\\'''`)).toBe("Bash: echo 'hi'");
    expect(about('/bin/zsh -lc "echo \\"$HOME\\" \\$x"')).toBe('Bash: echo "$HOME" $x');
    expect(about('/bin/bash -lc ls')).toBe('Bash: ls');
    const call = (server: string, id: string) =>
      completed({
        id,
        type: 'mcp_tool_call',
        server,
        tool: 'find',
        status: 'failed',
        error: { message: 'no' },
      });
    expect(run([call('emberline_browser', 'a'), call('docs', 'b')]).hooks).toEqual([
      ['PreToolUse', { tool_name: 'mcp__docs__find', message: 'mcp__docs__find' }],
      [
        'PostToolUse',
        { tool_name: 'mcp__docs__find', message: 'mcp__docs__find', tool_failed: true, tool_output: 'no' },
      ],
    ]);
  });

  it('ends a failed run with the reason and the exit code', () => {
    const limit = "You've hit your usage limit. Try again at 3:42 PM.";
    const failed = run(
      [
        { type: 'error', message: limit },
        { type: 'turn.failed', error: { message: limit } },
      ],
      1,
    );
    expect(failed.status).toBe(1);
    expect(failed.stdout.trim().split('\n').at(-1)).toBe(`ERROR: ${limit}`);
    // Something that is no event is shown as it is.
    expect(run(['Not signed in'], 1).stdout).toContain('Not signed in');
  });

  it('says that Codex is missing with the exit code a shell has for it', () => {
    const { status } = spawnSync(process.execPath, [runner, path.join(dir, 'nope'), 'exec']);
    expect(status).toBe(127);
  });
});
