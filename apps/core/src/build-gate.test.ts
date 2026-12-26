import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type ExecRequest, localCommandExecutor, setCommandExecutor } from './command-exec.js';
import { buildWorkspaceDemo, hasVerifiableBuildTarget, planGateSteps } from './factory/demo.js';
import { needsCheck } from './factory/toolchains.js';
import { inspectWorkspaceProject } from './factory/workspace-status.js';
import { setupFinishedIn } from './worktree-config/load.js';
import { rmTemp } from './test-rm.js';

let ws: string;

function files(entries: Record<string, string>): void {
  for (const [rel, content] of Object.entries(entries)) {
    mkdirSync(path.dirname(path.join(ws, rel)), { recursive: true });
    writeFileSync(path.join(ws, rel), content);
  }
}

const plan = async () =>
  (await planGateSteps(ws, [])).map((s) => `${path.relative(ws, s.cwd) || '.'}: ${s.display}`);

beforeEach(() => {
  ws = mkdtempSync(path.join(tmpdir(), 'gate-'));
});

afterEach(() => {
  setCommandExecutor(localCommandExecutor);
  rmTemp(ws);
});

describe('build gate planning', () => {
  it('builds firmware even when the repo also has a package.json', async () => {
    files({
      'package.json': JSON.stringify({ scripts: { build: 'vite build' } }),
      'node_modules/.keep': '',
      'platformio.ini': '[env:esp32dev]\nplatform = espressif32\n\n[env:native]\nplatform = native\n',
      'test/test_main.cpp': '',
    });
    expect(await plan()).toEqual(['.: npm run build', '.: pio run', '.: pio test -e native']);
  });

  it('checks a Tauri crate after the frontend build', async () => {
    files({
      'package.json': JSON.stringify({ scripts: { build: 'vite build' } }),
      'node_modules/.keep': '',
      'src-tauri/Cargo.toml': '[package]\nname = "app"\n',
    });
    expect(await plan()).toEqual(['.: npm run build', 'src-tauri: cargo check']);
  });

  it('assembles the Android app of a Capacitor or React Native project', async () => {
    files({
      'package.json': JSON.stringify({ scripts: { build: 'vite build' } }),
      'node_modules/.keep': '',
      'android/gradlew': '#!/bin/sh\n',
    });
    expect(await plan()).toEqual([
      '.: npm run build',
      'android: bash ./gradlew assembleDebug --no-daemon --console=plain',
    ]);
  });

  it('runs Flutter analysis and tests, and leaves Gradle to Flutter', async () => {
    files({ 'pubspec.yaml': 'name: app\n', 'test/widget_test.dart': '', 'android/gradlew': '#!/bin/sh\n' });
    expect(await plan()).toEqual([
      '.: flutter pub get',
      '.: flutter analyze --no-fatal-infos --no-fatal-warnings',
      '.: flutter test',
    ]);
    expect((await inspectWorkspaceProject(ws)).detectedStack).toBe('Flutter (Dart)');
  });

  it('falls back to Python, shell and make only when no toolchain project was found', async () => {
    files({ 'tool.py': 'print(1)\n', Makefile: 'all:\n' });
    expect((await planGateSteps(ws, ['tool.py', 'Makefile'])).map((s) => s.display)).toEqual([
      "python3 -m compileall -q -x '(^|/)([.]venv|venv|node_modules)/' .",
    ]);
  });

  // The workspace is agent-writable: a FIFO, a link or a huge file must neither block core nor be followed.
  const quickly = <T>(p: Promise<T>, ms = 2_000) =>
    Promise.race([p, new Promise<never>((_, reject) => setTimeout(() => reject(new Error('blocked')), ms))]);

  it('a FIFO package.json or platformio.ini does not block planning; their scripts and envs are not read', async () => {
    files({ 'node_modules/.keep': '', 'test/test_main.cpp': '' });
    execFileSync('mkfifo', [path.join(ws, 'package.json')]);
    execFileSync('mkfifo', [path.join(ws, 'platformio.ini')]);
    expect((await quickly(planGateSteps(ws, []))).map((s) => s.display)).toEqual(['pio run']);
  });

  it('a symlinked or oversized package.json is not read, so it adds no scripts', async () => {
    const outside = mkdtempSync(path.join(tmpdir(), 'gate-outside-'));
    try {
      writeFileSync(path.join(outside, 'package.json'), JSON.stringify({ scripts: { build: 'vite build' } }));
      writeFileSync(path.join(outside, 'platformio.ini'), '[env:native]\nplatform = native\n');
      files({ 'node_modules/.keep': '', 'test/test_main.cpp': '' });
      symlinkSync(path.join(outside, 'package.json'), path.join(ws, 'package.json'));
      symlinkSync(path.join(outside, 'platformio.ini'), path.join(ws, 'platformio.ini'));
      expect(await plan()).toEqual(['.: pio run']);

      rmSync(path.join(ws, 'package.json'));
      files({ 'package.json': `{"scripts":{"build":"x"},"pad":"${'x'.repeat(1024 * 1024)}"}` });
      expect(await plan()).toEqual(['.: pio run']);
    } finally {
      rmTemp(outside);
    }
  });
});

describe('build gate execution', () => {
  it('fails, with the install command, when the toolchain is missing instead of passing unbuilt firmware', async () => {
    files({ 'platformio.ini': '[env:esp32dev]\nplatform = espressif32\n' });
    const seen: ExecRequest[] = [];
    setCommandExecutor(async (request) => {
      seen.push(request);
      const missing = request.args[1] === 'command -v pio';
      return {
        exitCode: missing ? 1 : 0,
        signal: null,
        stdout: '',
        stderr: '',
        timedOut: false,
        truncated: false,
      };
    });
    const res = await buildWorkspaceDemo({ projectId: 'p', targetId: 'main', workspacePath: ws });
    expect(res.ok).toBe(false);
    expect(res.output).toContain('`pio` is not installed in the runner');
    expect(res.output).toContain('emberline-sdk install platformio');
    expect(seen.some((r) => r.args.includes('pio run'))).toBe(false);
  });

  it.each([
    ['installs .NET by itself, as the run of an app does, and then checks', 0],
    ['says what to do when that install does not work', 1],
  ])('%s', async (_, installExit) => {
    files({ 'Api.csproj': '<Project Sdk="Microsoft.NET.Sdk.Web">' });
    let installed = false;
    const seen: string[] = [];
    setCommandExecutor(async (request) => {
      seen.push(request.args[1] ?? '');
      const install = request.args[1] === 'emberline-sdk install dotnet';
      if (install) installed = installExit === 0;
      const exitCode = install ? installExit : request.args[1] === 'command -v dotnet' && !installed ? 1 : 0;
      return { exitCode, signal: null, stdout: '', stderr: '', timedOut: false, truncated: false };
    });
    const res = await buildWorkspaceDemo({ projectId: 'p', targetId: 'main', workspacePath: ws });
    expect(res.ok).toBe(installExit === 0);
    expect(seen).toContain('emberline-sdk install dotnet');
    expect(seen.some((command) => command.startsWith('dotnet build'))).toBe(installExit === 0);
    if (installExit) expect(res.output).toContain('`dotnet` is not installed in the runner');
  });

  it('runs every planned step once the toolchain is there', async () => {
    files({ 'platformio.ini': '[env:esp32dev]\nplatform = espressif32\n' });
    const seen: string[] = [];
    setCommandExecutor(async (request) => {
      seen.push([request.file, ...request.args].join(' '));
      return { exitCode: 0, signal: null, stdout: 'ok', stderr: '', timedOut: false, truncated: false };
    });
    const res = await buildWorkspaceDemo({ projectId: 'p', targetId: 'main', workspacePath: ws });
    expect(res.ok).toBe(true);
    expect(seen).toEqual(['sh -c command -v pio', 'sh -c pio run']);
  });
});

describe('approved worktree.yml checks', () => {
  it('replace the planned steps and run in the order build, lint, test (sh -c, in the worktree)', async () => {
    files({
      'package.json': JSON.stringify({ scripts: { build: 'vite build', test: 'vitest' } }),
      'node_modules/.keep': '',
    });
    const seen: ExecRequest[] = [];
    setCommandExecutor(async (request) => {
      seen.push(request);
      return { exitCode: 0, signal: null, stdout: 'ok', stderr: '', timedOut: false, truncated: false };
    });
    const res = await buildWorkspaceDemo({
      projectId: 'p',
      targetId: 'main',
      workspacePath: ws,
      checks: { test: 'make test', build: 'make all', lint: 'make lint' },
    });
    expect(res.ok).toBe(true);
    expect(seen.map((r) => [r.file, ...r.args].join(' '))).toEqual([
      'sh -c make all',
      'sh -c make lint',
      'sh -c make test',
    ]);
    expect(seen.every((r) => r.cwd === ws)).toBe(true);
  });

  it('stop at the first failing check', async () => {
    const seen: string[] = [];
    setCommandExecutor(async (request) => {
      seen.push(request.args[1] ?? '');
      const failed = request.args[1] === 'make lint';
      return {
        exitCode: failed ? 2 : 0,
        signal: null,
        stdout: '',
        stderr: failed ? 'lint error' : '',
        timedOut: false,
        truncated: false,
      };
    });
    const res = await buildWorkspaceDemo({
      projectId: 'p',
      targetId: 'main',
      workspacePath: ws,
      checks: { build: 'make all', lint: 'make lint', test: 'make test' },
    });
    expect(res.ok).toBe(false);
    expect(res.output).toContain('lint error');
    expect(seen).toEqual(['make all', 'make lint']);
  });

  it("a failing check's output ends with the command's own error and how the step ended, not its first lines again", async () => {
    const progress = Array.from({ length: 200 }, (_, i) => `#${i} progress`).join('\n');
    setCommandExecutor(async () => ({
      exitCode: 1,
      signal: null,
      stdout: '',
      stderr: `${progress}\nERROR: the real cause`,
      timedOut: false,
      truncated: false,
    }));
    const res = await buildWorkspaceDemo({
      projectId: 'p',
      targetId: 'main',
      workspacePath: ws,
      checks: { test: 'docker build --target check .' },
    });
    expect(res.ok).toBe(false);
    const lines = res.output.trimEnd().split('\n');
    expect(lines.at(-1)).toBe('The command exited with code 1.');
    expect(lines.at(-2)).toBe('ERROR: the real cause');
  });

  it('only some checks: the others are not run, and no detected step is added', async () => {
    files({ 'package.json': JSON.stringify({ scripts: { build: 'vite build' } }), 'node_modules/.keep': '' });
    const seen: string[] = [];
    setCommandExecutor(async (request) => {
      seen.push([request.file, ...request.args].join(' '));
      return { exitCode: 0, signal: null, stdout: '', stderr: '', timedOut: false, truncated: false };
    });
    await buildWorkspaceDemo({
      projectId: 'p',
      targetId: 'main',
      workspacePath: ws,
      checks: { test: 'pytest' },
    });
    expect(seen).toEqual(['sh -c pytest']);
  });

  it('make a workspace without a detected target verifiable', async () => {
    expect(await hasVerifiableBuildTarget(ws)).toBe(false);
    expect(await hasVerifiableBuildTarget(ws, {})).toBe(false);
    expect(await hasVerifiableBuildTarget(ws, { lint: 'true' })).toBe(true);
  });
});

describe('approved setup before the checks', () => {
  const ok = { exitCode: 0, signal: null, stdout: '', stderr: '', timedOut: false, truncated: false };
  const cmdOf = (r: ExecRequest) => (r.args[1] ?? '').replace(/^exec 2>&1\n/, '');

  it('runs the setup commands first, in order, in the workspace', async () => {
    const seen: ExecRequest[] = [];
    setCommandExecutor(async (request) => {
      seen.push(request);
      return ok;
    });
    const res = await buildWorkspaceDemo({
      projectId: 'p',
      targetId: 'main',
      workspacePath: ws,
      checks: { build: 'npm run build', test: 'npm test' },
      setup: ['npm ci', 'npx playwright install'],
    });
    expect(res.ok).toBe(true);
    expect(seen.map(cmdOf)).toEqual(['npm ci', 'npx playwright install', 'npm run build', 'npm test']);
    expect(seen.every((r) => r.cwd === ws)).toBe(true);
  });

  it('a failing setup command fails the build with its output and runs no check', async () => {
    const seen: string[] = [];
    setCommandExecutor(async (request) => {
      seen.push(cmdOf(request));
      return cmdOf(request) === 'npm ci' ? { ...ok, exitCode: 1, stdout: 'ERR! lockfile out of date' } : ok;
    });
    const res = await buildWorkspaceDemo({
      projectId: 'p',
      targetId: 'main',
      workspacePath: ws,
      checks: { build: 'npm run build' },
      setup: ['npm ci'],
    });
    expect(res.ok).toBe(false);
    expect(res.output).toContain('exit 1');
    expect(res.output).toContain('lockfile out of date');
    expect(seen).toEqual(['npm ci']);
  });

  it('does not run setup without approved checks', async () => {
    const seen: string[] = [];
    setCommandExecutor(async (request) => {
      seen.push(cmdOf(request));
      return ok;
    });
    await buildWorkspaceDemo({ projectId: 'p', targetId: 'main', workspacePath: ws, setup: ['npm ci'] });
    expect(seen).not.toContain('npm ci');
  });

  it('the gate skips setup only when the worktree setup finished and nothing failed after', () => {
    expect(setupFinishedIn(['spawned', 'worktree_setup_started', 'worktree_setup_finished'])).toBe(true);
    expect(setupFinishedIn(['worktree_setup_started', 'worktree_setup_failed'])).toBe(false);
    expect(setupFinishedIn(['worktree_setup_finished', 'worktree_setup_failed'])).toBe(false);
    expect(setupFinishedIn(['worktree_setup_skipped'])).toBe(false);
    expect(setupFinishedIn([])).toBe(false);
  });
});

describe('JVM, .NET and Python projects', () => {
  const ANDROID = "plugins { id 'com.android.application' }\n";

  it('builds and tests a JVM Gradle project, and assembles only an Android one', async () => {
    files({ gradlew: '', 'build.gradle.kts': 'plugins { id("org.springframework.boot") }\n' });
    expect(await plan()).toEqual(['.: bash ./gradlew build --no-daemon --console=plain']);
    expect((await inspectWorkspaceProject(ws)).detectedStack).toBe('Java / Kotlin (Gradle)');
    files({ 'app/build.gradle': ANDROID });
    expect(await plan()).toEqual(['.: bash ./gradlew assembleDebug --no-daemon --console=plain']);
    expect((await inspectWorkspaceProject(ws)).detectedStack).toBe('Android (Gradle)');
  });

  it('verifies a Maven project once, through its wrapper when it has one', async () => {
    files({ 'pom.xml': '<project/>' });
    expect(await plan()).toEqual(['.: mvn -B -ntp verify']);
    files({ mvnw: '', gradlew: '', 'build.gradle': '' });
    expect(await plan()).toEqual(['.: bash ./mvnw -B -ntp verify']);
    expect(await hasVerifiableBuildTarget(ws)).toBe(true);
  });

  it('builds and tests the .NET solution nearest the root, else each project', async () => {
    const command = (t: string) =>
      `.: dotnet build ${t} -p:EnableWindowsTargeting=true && dotnet test ${t} --no-build`;
    files({ 'src/Api/Api.csproj': '', 'tests/Api.Tests/Api.Tests.csproj': '', 'src/Api/obj/x.csproj': '' });
    expect(await plan()).toEqual([
      command('src/Api/Api.csproj'),
      command('tests/Api.Tests/Api.Tests.csproj'),
    ]);
    files({ 'src/My Shop.sln': '', 'src/Api/Old.sln': '' });
    expect(await plan()).toEqual([command("'src/My Shop.sln'")]);
    files({ 'Shop.slnx': '', 'A.sln': '' });
    expect(await plan()).toEqual([command('Shop.slnx')]);
    expect(await hasVerifiableBuildTarget(ws)).toBe(true);
  });

  it('builds a Go module without leaving its program in the folder', async () => {
    files({ 'go.mod': 'module example/shop\n', 'main.go': 'package main\n\nfunc main() {}\n' });
    expect(await plan()).toEqual(['.: go build -o /dev/null ./... && go test ./...']);
  });

  it('runs pytest in a virtual environment, with the packages the project names', async () => {
    files({ 'requirements.txt': 'fastapi\n', 'requirements-dev.txt': 'pytest\n', 'tests/test_a.py': '' });
    expect((await plan()).slice(1)).toEqual([
      '.: python3 -m venv .venv && .venv/bin/python -m pip install -q -r requirements.txt -r requirements-dev.txt pytest',
      '.: .venv/bin/python -m pytest || [ $? -eq 5 ]',
    ]);
  });

  it('installs a pyproject with its test extra or group, and uses the test command of Django', async () => {
    files({
      'pyproject.toml':
        '[project]\nname = "a"\ndependencies = ["x[y]"]\n\n[project.optional-dependencies]\ndocs = ["sphinx"]\ndev = ["pytest"]\n\n[dependency-groups]\ntest = ["pytest"]\n',
    });
    expect((await plan())[1]).toContain("pip install -q -e '.[dev]' --group test pytest");
    rmSync(path.join(ws, 'pyproject.toml'));
    files({ 'requirements.txt': 'django\n', 'manage.py': '' });
    expect((await plan())[2]).toBe('.: .venv/bin/python manage.py test --noinput');
  });

  it('a Python project without tests is only compiled', async () => {
    files({ 'requirements.txt': 'flask\n', 'app.py': '' });
    expect((await planGateSteps(ws, ['app.py'])).map((s) => s.display)).toEqual([
      "python3 -m compileall -q -x '(^|/)([.]venv|venv|node_modules)/' .",
    ]);
  });

  it('a failing test fails the gate, and the engine variables reach detected steps', async () => {
    files({
      'pom.xml': '<project/>',
      mvnw: 'echo "host=$DOCKER_HOST"; echo "Tests run: 1, Failures: 1"; exit 1\n',
    });
    files({ 'bin/java': '#!/bin/sh\n' });
    execFileSync('chmod', ['+x', path.join(ws, 'bin/java')]);
    const PATH = `${path.join(ws, 'bin')}:${process.env.PATH}`;
    const res = await buildWorkspaceDemo({
      projectId: 'p',
      targetId: 'main',
      workspacePath: ws,
      env: { DOCKER_HOST: 'unix:///x.sock', PATH },
    });
    // The look for java runs in the runner's own environment; without it the gate names the install.
    if (res.output.includes('is not installed')) expect(res.output).toContain('emberline-sdk install java');
    else expect(res.output).toContain('host=unix:///x.sock');
    expect(res.ok).toBe(false);
  });

  it('knows which changes need a check', () => {
    for (const f of [
      'src/A.cs',
      'pom.xml',
      'main.tf',
      'chart/templates/web.yaml',
      'a/b.py',
      'Dockerfile',
      'x.ts',
    ])
      expect(needsCheck(f), f).toBe(true);
    for (const f of [
      'README.md',
      'docs/a.txt',
      'logo.png',
      'data.json',
      'index.html',
      'a.css',
      'LICENSE',
      'py',
    ])
      expect(needsCheck(f), f).toBe(false);
  });
});
