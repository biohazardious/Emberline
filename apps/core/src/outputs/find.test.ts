import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { worktreeHasUncommittedWork } from '../runs/git.js';
import { rmTemp } from '../test-rm.js';
import { BUILDS_DIR, listBuildOutputs } from './find.js';
import { elfHeader, machoHeader, peHeader } from '../test-program-headers.js';

let wt: string;
beforeEach(() => {
  wt = mkdtempSync(path.join(tmpdir(), 'find-'));
});
afterEach(() => rmTemp(wt));

function put(rel: string, content: Buffer | string = elfHeader(), mode = 0o755): void {
  mkdirSync(path.dirname(path.join(wt, rel)), { recursive: true });
  writeFileSync(path.join(wt, rel), content, { mode });
}
const git = (...args: string[]) =>
  execFileSync('git', ['-C', wt, '-c', 'user.email=t@example.com', '-c', 'user.name=t', ...args]);
const listed = async () => Object.fromEntries((await listBuildOutputs(wt)).map((o) => [o.path, o.platform]));

describe('listBuildOutputs', () => {
  it('finds a Go program for Linux beside the one for Windows, wherever the project builds to', async () => {
    put('src/build/remote.exe', peHeader());
    put('src/build/remote');
    put('server');
    put('dist/remote-1.2_linux.arm64', elfHeader({ machine: 183 }));
    put('dist/remote-darwin-arm64', machoHeader());
    expect(await listed()).toEqual({
      'src/build/remote.exe': 'windows/amd64',
      'src/build/remote': 'linux/amd64',
      server: 'linux/amd64',
      'dist/remote-1.2_linux.arm64': 'linux/arm64',
      'dist/remote-darwin-arm64': 'macos/arm64',
    });
  });

  it('leaves out what is no program or only a step of the build', async () => {
    put('gradlew', '#!/bin/sh\n'.repeat(20));
    put('LICENSE', 'x'.repeat(200), 0o644);
    put('not-executable', elfHeader(), 0o644);
    put('build/libthing.so.1.2');
    put('pkg/server.test');
    put('target/release/build/x-1/build-script-build');
    put('target/release/tool');
    put('obj/Release/apphost');
    put('vendor/bin/protoc');
    put('.tools/go/bin/go');
    put('node_modules/esbuild/bin/esbuild');
    put('release/linux-unpacked/app');
    put('bin/Release/net10.0/App');
    put('bin/Release/net10.0/App.dll', 'x');
    put('build/linux/x64/release/bundle/game');
    put('build/linux/x64/release/bundle/lib/libapp.so');
    expect(await listed()).toEqual({ 'target/release/tool': 'linux/amd64' });
  });

  it('takes every file of the builds folder, and programs in the folders below it', async () => {
    put(`${BUILDS_DIR}/app-linux-amd64`);
    put(`${BUILDS_DIR}/app.tar.gz`, 'x', 0o644);
    put(`${BUILDS_DIR}/plugin.jar`, 'x', 0o644);
    put(`${BUILDS_DIR}/.gitignore`, '*', 0o644);
    put(`${BUILDS_DIR}/linux-arm64/app`, elfHeader({ machine: 183 }));
    put(`${BUILDS_DIR}/linux-arm64/readme.txt`, 'x', 0o644);
    put('.emberline/browser/tool');
    expect(await listed()).toEqual({
      [`${BUILDS_DIR}/app-linux-amd64`]: 'linux/amd64',
      [`${BUILDS_DIR}/app.tar.gz`]: null,
      [`${BUILDS_DIR}/plugin.jar`]: null,
      [`${BUILDS_DIR}/linux-arm64/app`]: 'linux/arm64',
    });
  });

  it('keeps the builds folder when there is more than fits', async () => {
    put(`${BUILDS_DIR}/app.zip`, 'x');
    for (let i = 0; i < 120; i++) put(`out/tool-${i}`);
    const outputs = await listBuildOutputs(wt);
    expect(outputs).toHaveLength(50);
    expect(outputs.map((o) => o.path)).toContain(`${BUILDS_DIR}/app.zip`);
  });

  it('does not offer a program that belongs to the repository, nor follow a link', async () => {
    git('init', '-q', '-b', 'main');
    put('tools/[x]');
    put('tools/checked.exe', peHeader());
    git('add', '-A');
    git('commit', '-q', '-m', 'tools');
    put('server');
    symlinkSync(process.execPath, path.join(wt, 'node-link'));
    expect(await listed()).toEqual({ server: 'linux/amd64', 'tools/checked.exe': 'windows/amd64' });
  });

  it('is empty for a worktree that is gone', async () => {
    expect(await listBuildOutputs(path.join(wt, 'gone'))).toEqual([]);
  });
});

it('files in the builds folder are no uncommitted work that keeps a worktree', async () => {
  git('init', '-q', '-b', 'main');
  git('commit', '-q', '--allow-empty', '-m', 'init');
  put(`${BUILDS_DIR}/app`);
  expect(await worktreeHasUncommittedWork(wt)).toBe(false);
  put('.emberline/worktree.yml', 'x');
  expect(await worktreeHasUncommittedWork(wt)).toBe(true);
});
