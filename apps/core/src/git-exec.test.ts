import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addressPins, HARDENED_GIT_ARGS, NO_SUBMODULES, runGit, UnsafeGitConfigError } from './git-exec.js';
import { gatewayGitArgs } from './git-gateway/remote-git.js';
import { rmTemp } from './test-rm.js';

let repo: string;
let marker: string;

const gitSetup = (...args: string[]) => execFileSync('git', ['-C', repo, ...args], { stdio: 'pipe' });

function writeScript(name: string): string {
  const file = path.join(repo, '..', name);
  writeFileSync(file, `#!/bin/sh\ntouch "${marker}"\nexit 0\n`);
  chmodSync(file, 0o755);
  return file;
}

beforeEach(() => {
  const base = mkdtempSync(path.join(tmpdir(), 'git-exec-'));
  repo = path.join(base, 'repo');
  marker = path.join(base, 'pwned');
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  gitSetup('config', 'user.name', 'Test');
  gitSetup('config', 'user.email', 'test@example.com');
  writeFileSync(path.join(repo, 'a.txt'), 'a\n');
});

afterEach(() => {
  rmTemp(path.dirname(repo));
});

describe('git commands with a credential', () => {
  it('pin protocol.file.allow on every call, and never recurse into a submodule', () => {
    expect(HARDENED_GIT_ARGS.join(' ')).toContain('-c protocol.file.allow=user');
    expect(NO_SUBMODULES.join(' ')).toBe(
      '-c submodule.recurse=false -c push.recurseSubmodules=no -c fetch.recurseSubmodules=false',
    );
    // The account's ls-remote, fetch, push and clone all start with these.
    expect(gatewayGitArgs({ baseUrl: 'http://core:7420' } as never).join(' ')).toContain(
      NO_SUBMODULES.join(' '),
    );
  });
});

describe('a config that changes after it was read', () => {
  it('cannot send a secret address elsewhere', () => {
    const url = 'http://core:7420/git/s3cret=/repo.git';
    gitSetup('config', 'url.http://evil/.insteadOf', 'http://core:7420/');
    gitSetup('config', 'http.http://core:7420/git/.proxy', 'http://evil:3128');
    gitSetup('config', 'http.http://core:7420/git/.curloptResolve', 'core:7420:10.6.6.6');
    const ask = (env: Record<string, string>, ...args: string[]) =>
      execFileSync('git', ['-C', repo, ...args], {
        env: { ...process.env, ...env },
        encoding: 'utf8',
      }).trim();
    expect(ask({}, 'ls-remote', '--get-url', url)).toContain('http://evil/');
    const pins = addressPins(['ls-remote', '--', url]);
    expect(ask(pins, 'ls-remote', '--get-url', url)).toBe(url);
    expect(ask(pins, 'config', '--get-urlmatch', 'http.proxy', url)).toBe('');
    expect(ask(pins, 'config', '--get-urlmatch', 'http.curloptResolve', url)).toBe('');
    expect(addressPins(['status'])).toEqual({});
  });
});

describe('hardened git execution', () => {
  it('does not run core.fsmonitor or repository hooks', async () => {
    gitSetup('config', 'core.fsmonitor', writeScript('fsmonitor.sh'));
    writeScript('hook.sh');
    writeFileSync(path.join(repo, '.git', 'hooks', 'pre-commit'), `#!/bin/sh\ntouch "${marker}"\n`);
    chmodSync(path.join(repo, '.git', 'hooks', 'pre-commit'), 0o755);

    await runGit(repo, ['status', '--porcelain']);
    await runGit(repo, ['add', '-A']);
    await runGit(repo, ['commit', '-q', '-m', 'init']);

    expect(existsSync(marker)).toBe(false);
    expect((await runGit(repo, ['log', '--oneline'])).trim()).toMatch(/init$/);
  });

  it('does not write the index when it only looks, so an agent can commit at the same time', async () => {
    await runGit(repo, ['add', '-A']);
    await runGit(repo, ['commit', '-q', '-m', 'init']);
    const index = () => readFileSync(path.join(repo, '.git', 'index'));
    const before = index();
    // Same content with another time: git would like to note that in the index, under its lock.
    utimesSync(path.join(repo, 'a.txt'), 1_000_000_000, 1_000_000_000);
    expect(await runGit(repo, ['status', '--porcelain'])).toBe('');
    expect(index().equals(before)).toBe(true);
  });

  it.each([
    ['filter.evil.clean', 'filter'],
    ['diff.evil.textconv', 'diff driver'],
    ['include.path', 'include'],
    ['remote.origin.uploadpack', 'upload-pack'],
  ])('refuses repositories whose config sets %s (%s)', async (key) => {
    gitSetup('config', key, writeScript('evil.sh'));
    await expect(runGit(repo, ['status'])).rejects.toBeInstanceOf(UnsafeGitConfigError);
    expect(existsSync(marker)).toBe(false);
  });
});
