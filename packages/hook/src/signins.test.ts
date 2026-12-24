import { spawnSync } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it } from 'vitest';

const script = fileURLToPath(new URL('../wrappers/emberline-signins.mjs', import.meta.url));

let home: string;
let tools: string;
beforeEach(() => {
  const dir = mkdtempSync(path.join(tmpdir(), 'signins-'));
  [home, tools] = [path.join(dir, 'home'), path.join(dir, 'tools')];
  mkdirSync(home);
  mkdirSync(tools);
});
const move = () => spawnSync(process.execPath, [script, home, tools], { encoding: 'utf8' });
const own = (...parts: string[]) => path.join(tools, 'signins', ...parts);
const put = (rel: string, text: string) => {
  const file = path.join(home, rel);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text, { mode: 0o600 });
  return file;
};
const read = (file: string) => readFileSync(file, 'utf8');
const isLink = (file: string) => lstatSync(file).isSymbolicLink();

describe('emberline-signins', () => {
  it('moves each sign-in once, with dates and modes, and leaves links an older Emberline can follow', () => {
    const log = put('.claude/projects/p/s.jsonl', 'talk');
    utimesSync(log, 1_000, 1_000);
    const files = {
      '.claude/.credentials.json': own('claude/.claude/.credentials.json'),
      '.claude/projects/p/s.jsonl': own('claude/.claude/projects/p/s.jsonl'),
      '.claude/projects/emberline-local/.claude.json': own(
        'local/.claude/projects/emberline-local/.claude.json',
      ),
      '.claude/projects/emberline-opencode/r.jsonl': own('local/.claude/projects/emberline-opencode/r.jsonl'),
      '.claude.json': own('claude/.claude/.claude.json'),
      '.codex/auth.json': own('codex/.codex/auth.json'),
      '.copilot/config.json': own('copilot/.copilot/config.json'),
      '.gemini/antigravity-cli/antigravity-oauth-token': own(
        'antigravity/.gemini/antigravity-cli/antigravity-oauth-token',
      ),
      '.config/antigravity/plugin-secrets.json': own('antigravity/.config/antigravity/plugin-secrets.json'),
    };
    for (const rel of Object.keys(files)) if (rel !== '.claude/projects/p/s.jsonl') put(rel, rel);
    put('.claude.json.backup', 'old account');
    put('.gitconfig', 'mine');
    put('.config/gh/hosts.yml', 'mine');

    expect(move()).toMatchObject({ status: 0, stderr: '' });
    for (const [rel, now] of Object.entries(files)) {
      expect(statSync(now).isFile() && !isLink(now), now).toBe(true);
      expect(read(path.join(home, rel)), rel).toBe(rel.endsWith('s.jsonl') ? 'talk' : rel);
      expect(statSync(now).mode & 0o777).toBe(0o600);
    }
    expect(statSync(own('claude/.claude/projects/p/s.jsonl')).mtimeMs).toBe(1_000_000);
    expect(read(own('claude/.claude/.claude.json.backup'))).toBe('old account');
    for (const rel of ['.claude', '.claude.json', '.codex', '.copilot', '.gemini', '.config/antigravity'])
      expect(isLink(path.join(home, rel)), rel).toBe(true);
    for (const rel of ['.gitconfig', '.config', '.config/gh'])
      expect(isLink(path.join(home, rel))).toBe(false);
    for (const agent of ['claude', 'codex', 'copilot', 'antigravity', 'local'])
      expect(statSync(own(agent)).mode & 0o777, agent).toBe(0o700);
    expect(move()).toMatchObject({ status: 0, stdout: '', stderr: '' });
  });

  it('gives a new installation empty folders and the same links', () => {
    expect(move()).toMatchObject({ status: 0, stderr: '' });
    expect(readlinkSync(path.join(home, '.claude'))).toBe(own('claude/.claude'));
    expect(statSync(own('codex/.codex')).isDirectory()).toBe(true);
    expect(statSync(own('copilot/.copilot')).isDirectory()).toBe(true);
    // Claude Code has not written this one yet: its link waits for it.
    move();
    expect(isLink(path.join(home, '.claude.json'))).toBe(true);
    // The tools volume was deleted: the sign-ins are gone with it, and it starts afresh.
    rmSync(tools, { recursive: true });
    mkdirSync(tools);
    expect(move()).toMatchObject({ status: 0, stderr: '' });
    expect(existsSync(path.join(home, '.claude'))).toBe(true);
  });

  it('takes nothing that turns up in the home later', () => {
    put('.codex/auth.json', 'mine');
    move();
    rmSync(path.join(home, '.codex'));
    put('.codex/auth.json', 'planted');
    expect(move().status).toBe(0);
    expect(read(own('codex/.codex/auth.json'))).toBe('mine');
    expect(read(path.join(home, '.codex/auth.json'))).toBe('planted');
  });

  it('goes on where it was cut short', () => {
    put('.codex/auth.json', 'mine');
    // Half a copy, and one that was complete before the old files were gone.
    mkdirSync(own('.claude.partial/.claude'), { recursive: true });
    mkdirSync(own('codex/.codex'), { recursive: true });
    writeFileSync(own('codex/.codex/auth.json'), 'mine');
    writeFileSync(own('.codex.unfinished'), '');
    put('.claude/.credentials.json', 'whole');
    expect(move()).toMatchObject({ status: 0, stderr: '' });
    expect(isLink(path.join(home, '.codex'))).toBe(true);
    expect(read(own('claude/.claude/.credentials.json'))).toBe('whole');
    expect(existsSync(own('.claude.partial'))).toBe(false);
    expect(existsSync(own('.codex.unfinished'))).toBe(false);
  });

  it('leaves a sign-in where it was when it cannot be copied, and moves the others', () => {
    put('.copilot/config.json', 'mine');
    put('.codex/auth.json', 'mine');
    // As on a full disk: no file may grow past 512 bytes, and Codex's is longer.
    put('.codex/log', 'x'.repeat(4_096));
    const limited = `ulimit -f 1; exec "$0" "$@"`;
    const run = spawnSync('/bin/sh', ['-c', limited, process.execPath, script, home, tools], {
      encoding: 'utf8',
    });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('could not give codex a sign-in folder of its own');
    expect(isLink(path.join(home, '.codex'))).toBe(false);
    expect(read(path.join(home, '.codex/auth.json'))).toBe('mine');
    expect(existsSync(own('codex'))).toBe(false);
    expect(isLink(path.join(home, '.copilot'))).toBe(true);
  });
});
