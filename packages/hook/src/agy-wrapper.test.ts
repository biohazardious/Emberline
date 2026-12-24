import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const wrapper = fileURLToPath(new URL('../wrappers/agy', import.meta.url));

/**
 * The wrapper on a runner home of its own (never the host's /home/node, which may be signed in),
 * with stand-ins for agy and a leftover gemini binary that record being called.
 */
function runWrapper(
  signIn: Record<string, string>,
  args = ['--model', 'gemini-pro'],
  version = '1.6.2',
  env: Record<string, string> = {},
) {
  const dir = mkdtempSync(path.join(tmpdir(), 'agy-'));
  const home = path.join(dir, 'home');
  const tools = path.join(dir, 'tools');
  const bin = path.join(dir, 'bin');
  const calls = path.join(dir, 'calls');
  mkdirSync(path.join(tools, 'bin'), { recursive: true });
  mkdirSync(bin);
  for (const [rel, body] of Object.entries(signIn)) {
    mkdirSync(path.dirname(path.join(home, rel)), { recursive: true });
    writeFileSync(path.join(home, rel), body);
  }
  for (const [file, name] of [
    [path.join(tools, 'bin', 'agy'), 'agy'],
    [path.join(bin, 'gemini'), 'gemini'],
  ] as const) {
    writeFileSync(
      file,
      `#!/bin/sh\nif [ "$1" = --version ]; then echo ${version}; exit 0; fi\necho "${name} $*" >> ${JSON.stringify(calls)}\n`,
    );
    chmodSync(file, 0o755);
  }
  const res = spawnSync('bash', [wrapper, ...args], {
    env: {
      PATH: `${bin}:${process.env.PATH ?? ''}`,
      HOME: home,
      EMBERLINE_RUNNER_HOME: home,
      EMBERLINE_TOOLS_DIR: tools,
      GEMINI_API_KEY: 'k',
      ...env,
    },
    encoding: 'utf8',
  });
  const called = existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\n') : [];
  return { res, called };
}

describe('agy wrapper', () => {
  it('without an agy sign-in it asks for one and never falls back to a gemini binary', () => {
    const { res, called } = runWrapper({});
    expect(res.status).toBe(41);
    expect(res.stderr).toContain('is not signed in yet');
    expect(called).toEqual([]);
  });

  it('an empty sign-in file is no sign-in', () => {
    const { res, called } = runWrapper({ '.gemini/antigravity-cli/antigravity-oauth-token': '' });
    expect(res.status).toBe(41);
    expect(called).toEqual([]);
  });

  it.each([
    '.gemini/antigravity-cli/antigravity-oauth-token',
    '.gemini/antigravity-cli/antigravity-oauth-token-unified',
    '.config/antigravity/plugin-secrets.json',
  ])('signed in through %s it runs agy, never gemini', (file) => {
    const { res, called } = runWrapper({ [file]: '{"token":"x"}' });
    expect(res.status).toBe(0);
    expect(called).toEqual(['agy --effort high']);
  });

  it('runs agy in a home of its own, which leads to everything shared but the other agents', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'agy-own-'));
    const [home, tools] = [path.join(dir, 'home'), path.join(dir, 'tools')];
    const own = path.join(tools, 'signins/antigravity');
    for (const rel of [
      '.ssh',
      '.claude',
      '.codex',
      '.copilot',
      '.gemini',
      '.config/git',
      '.config/antigravity',
    ])
      mkdirSync(path.join(home, rel), { recursive: true });
    for (const rel of ['.gitconfig', '.claude.json']) writeFileSync(path.join(home, rel), rel);
    for (const rel of [path.join(own, '.gemini/antigravity-cli'), path.join(tools, 'bin')])
      mkdirSync(rel, { recursive: true });
    writeFileSync(path.join(own, '.gemini/antigravity-cli/antigravity-oauth-token'), 'x');
    writeFileSync(path.join(tools, 'bin/agy'), '#!/bin/sh\necho "$HOME"; ls -A "$HOME" "$HOME/.config"\n');
    chmodSync(path.join(tools, 'bin/agy'), 0o755);
    const run = () =>
      spawnSync('bash', [wrapper, '--model', 'x'], {
        env: {
          PATH: process.env.PATH ?? '',
          HOME: home,
          EMBERLINE_RUNNER_HOME: home,
          EMBERLINE_TOOLS_DIR: tools,
        },
        encoding: 'utf8',
      });
    const seen = `${own}\n${own}:\n.config\n.gemini\n.gitconfig\n.ssh\n\n${own}/.config:\ngit\n`;
    expect(run()).toMatchObject({ status: 0, stdout: seen });
    expect(run()).toMatchObject({ status: 0, stdout: seen });
    expect(readFileSync(path.join(own, '.gitconfig'), 'utf8')).toBe('.gitconfig');
  });

  it('hands agy update and agy --version on without a sign-in', () => {
    expect(runWrapper({}, ['update']).called).toEqual(['agy update']);
    expect(runWrapper({}, ['--version']).res.stdout).toContain('1.6.2');
  });

  it('runs on the Gemini key only when the run chose it, with or without a sign-in', () => {
    const called = 'agy --effort high --settings {"modelProvider":"gemini"}';
    const chosen = { EMBERLINE_AGY_API_KEY: '1' };
    const args = ['--model', 'gemini-pro'];
    const token = { '.gemini/antigravity-cli/antigravity-oauth-token-unified': 'x' };
    expect(runWrapper({}, args, '1.6.2', chosen).called).toEqual([called]);
    expect(runWrapper(token, args, '1.6.2', chosen).called).toEqual([called]);
    // The key in the environment alone is no choice.
    expect(runWrapper(token, args).called).toEqual(['agy --effort high']);
    const noKey = runWrapper(token, args, '1.6.2', { ...chosen, GEMINI_API_KEY: '' });
    expect(noKey.res.status).toBe(41);
    expect(noKey.called).toEqual([]);
  });

  it('refuses what would change something in a plan, and lets the plan use the tools of Emberline', () => {
    const token = { '.gemini/antigravity-cli/antigravity-oauth-token-unified': 'x' };
    const settings = (env: Record<string, string> = {}) => {
      const [call] = runWrapper(token, ['--mode', 'plan', '-p', 'do it'], '1.6.2', env).called;
      expect(call).toContain('--mode plan --settings {');
      return JSON.parse(/--settings (\{.*\}) -p do it$/.exec(call!)![1]!);
    };
    const permissions = {
      allow: ['mcp(emberline/*)', 'mcp(emberline_browser/*)'],
      deny: ['write_file(*)', 'command(*)', 'unsandboxed(*)', 'execute_url(*)'],
    };
    expect(settings()).toEqual({ permissions });
    expect(settings({ EMBERLINE_AGY_API_KEY: '1' })).toEqual({ modelProvider: 'gemini', permissions });
  });

  it.each([
    // `agy login` came with 1.5.28; an older one signs in from its own screen.
    { version: '1.6.2', args: ['login'], called: 'agy login --no-browser' },
    { version: '1.5.28', args: ['login'], called: 'agy login --no-browser' },
    { version: '1.5.9', args: ['login'], called: 'agy' },
    { version: 'unknown', args: ['login'], called: 'agy' },
    { version: '1.6.2', args: ['login', '--status'], called: 'agy login --status' },
    { version: '1.6.2', args: [], called: 'agy' },
  ])('agy $version: `agy $args` runs `$called` without a sign-in', ({ version, args, called }) => {
    const run = runWrapper({}, args, version);
    expect(run.res.status).toBe(0);
    expect(run.called.map((c) => c.trim())).toEqual([called]);
  });
});
