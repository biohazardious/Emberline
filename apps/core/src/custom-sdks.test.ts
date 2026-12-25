import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { type CustomSdk, CustomSdkInput, type ToolchainStatusResponse } from '@emberline/protocol';
import { PtydServer } from '@emberline/ptyd/server';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { authHeaders, createTestApp, setupAndLogin, type TestApp } from './test-utils.js';
import { customSdkEnv, customSdkPrompt } from './toolchain/custom-sdks.js';

const SCRIPT = path.resolve(import.meta.dirname, '../../../packages/hook/wrappers/emberline-sdk');

let t: TestApp;
let ptydServer: PtydServer;
let cookie: string;
let tools: string;
let sdk: CustomSdk;
let dir: string;
let command: string;
const { EMBERLINE_TOOLS_DIR, EMBERLINE_SDK_COMMAND } = process.env;
const before = { EMBERLINE_TOOLS_DIR, EMBERLINE_SDK_COMMAND };

const executable = (file: string, text: string) => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text, { mode: 0o755 });
};

beforeEach(async () => {
  dir = mkdtempSync(path.join(tmpdir(), 'sdks-'));
  tools = path.join(dir, 'ai-tools');
  // An archive with one folder in it, as most publishers make them.
  const packed = path.join(dir, 'packed');
  executable(path.join(packed, 'chip-1.0/bin/chip-cc'), '#!/bin/sh\necho "chip from $(dirname "$0") $1"\n');
  executable(path.join(packed, 'chip-1.0/bin/node'), '#!/bin/sh\necho old\n');
  const archive = path.join(dir, 'chip.tar.gz');
  execFileSync('tar', ['-czf', archive, '-C', packed, 'chip-1.0']);
  // The real emberline-sdk, with a curl that "downloads" that archive.
  const curl = `#!/bin/bash\nwhile [ "$1" != -o ]; do shift; done\ncp ${archive} "$2"\n`;
  executable(path.join(dir, 'fake/curl'), curl);
  command = path.join(dir, 'emberline-sdk');
  executable(
    command,
    `#!/bin/bash\nPATH="${dir}/fake:$PATH" EMBERLINE_TOOLS_DIR="${tools}" exec bash "${SCRIPT}" "$@"\n`,
  );
  process.env.EMBERLINE_TOOLS_DIR = tools;
  process.env.EMBERLINE_SDK_COMMAND = command;
  sdk = {
    name: 'Chip Tools 1.0',
    url: 'https://example.com/chip.tar.gz',
    sha256: createHash('sha256').update(readFileSync(archive)).digest('hex'),
    programs: 'bin',
    variables: [{ name: 'CHIP_HOME', value: '{folder}/lib' }],
  };

  t = await createTestApp();
  ptydServer = new PtydServer({ socketPath: t.config.ptydSocket });
  await ptydServer.listen();
  t.ptyd.start();
  await t.ptyd.waitUntilConnected();
  cookie = await setupAndLogin(t.app);
});

afterEach(async () => {
  for (const [name, value] of Object.entries(before))
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  await ptydServer.close();
  await t.close();
  rmSync(dir, { recursive: true, force: true });
});

const call = async (method: 'GET' | 'POST' | 'DELETE', url: string, payload?: object) => {
  const res = await t.app.inject({
    method,
    url: `/api/toolchain/${url}`,
    headers: authHeaders(cookie),
    ...(payload ? { payload } : {}),
  });
  return { status: res.statusCode, body: res.json<ToolchainStatusResponse & { message?: string }>() };
};
const row = async () =>
  (await call('GET', 'status')).body.sdks.find(({ id }) => id === 'custom-chip-tools-1-0');
const act = async (action: 'install' | 'uninstall') => {
  expect((await call('POST', 'sdk/custom-chip-tools-1-0/action', { action })).status).toBe(200);
  await expect.poll(async () => (await row())?.installing, { timeout: 10_000 }).toBe(false);
};
const inRunner = (script: string, inheritEnv = true) =>
  t.ptyd.get().exec({ file: '/bin/sh', args: ['-c', script], cwd: t.config.workspacesDir, inheritEnv });

it('installs an SDK a person added, with its programs and variables, and removes it again', async () => {
  const added = await call('POST', 'custom-sdks', sdk);
  expect(added.status).toBe(200);
  expect(await row()).toMatchObject({ label: 'Chip Tools 1.0', installed: false, custom: sdk });
  expect(customSdkEnv(t.db)).toEqual({});
  expect(customSdkPrompt(t.db)).toBeNull();

  await act('install');
  expect((await row())?.installed).toBe(true);
  const folder = path.join(tools, 'sdk/custom/chip-tools-1-0');
  // A script still finds its own folder, and the agents' Node is not replaced.
  expect(execFileSync(path.join(tools, 'sdk/bin/chip-cc'), ['a b'], { encoding: 'utf8' })).toBe(
    `chip from ${folder}/bin a b\n`,
  );
  expect(readdirSync(path.join(tools, 'sdk/bin'))).toEqual(['chip-cc']);
  expect((await inRunner('echo "$CHIP_HOME"')).stdout).toBe(`${folder}/lib\n`);
  expect((await inRunner('echo "$CHIP_HOME"', false)).stdout).toBe('\n');
  expect(customSdkPrompt(t.db)).toContain(`Chip Tools 1.0, in ${folder} (sets CHIP_HOME)`);

  const removed = await call('DELETE', 'custom-sdks/chip-tools-1-0');
  expect(removed.status).toBe(200);
  expect(await row()).toBeUndefined();
  expect(existsSync(folder)).toBe(false);
  expect(readdirSync(path.join(tools, 'sdk/bin'))).toEqual([]);
  expect((await inRunner('echo "$CHIP_HOME"')).stdout).toBe('\n');
}, 20_000);

it('installs nothing when the checksum differs or the program folder is not there', async () => {
  for (const wrong of [{ sha256: 'a'.repeat(64) }, { programs: 'tools' }]) {
    expect((await call('POST', 'custom-sdks', { ...sdk, ...wrong })).status).toBe(200);
    await act('install');
    expect((await row())?.installed).toBe(false);
    expect(existsSync(path.join(tools, 'sdk/custom/chip-tools-1-0'))).toBe(false);
    expect((await call('DELETE', 'custom-sdks/chip-tools-1-0')).status).toBe(200);
  }
}, 20_000);

it('does not take another archive for the approved one', async () => {
  await call('POST', 'custom-sdks', sdk);
  await act('install');
  writeFileSync(path.join(tools, 'sdk/custom/.installed/chip-tools-1-0'), `Chip\n${'b'.repeat(64)}\nbin\n`);
  expect((await row())?.installed).toBe(false);
  expect(customSdkEnv(t.db)).toEqual({});
  // A pipe in its place would hold up core for good.
  rmSync(path.join(tools, 'sdk/custom/.installed/chip-tools-1-0'));
  execFileSync('mkfifo', [path.join(tools, 'sdk/custom/.installed/chip-tools-1-0')]);
  expect(customSdkEnv(t.db)).toEqual({});
}, 20_000);

it('refuses what it cannot install and variables that would change every program', async () => {
  const said = async (change: object) =>
    (await call('POST', 'custom-sdks', { ...sdk, ...change })).body.message;
  expect(await said({ url: 'http://example.com/a.zip' })).toContain('beginning with https://');
  expect(await said({ url: 'https://me:secret@example.com/a.zip' })).toContain('beginning with https://');
  expect(await said({ sha256: 'abc' })).toContain('64 characters');
  expect(await said({ name: '../x' })).toContain('Write a name');
  for (const programs of ['../bin', '/bin', 'a/../..', '-rf', 'a\nb'])
    expect(await said({ programs })).toContain('program folder');
  for (const name of [
    'PATH',
    'LD_PRELOAD',
    '_JAVA_OPTIONS',
    'NODE_OPTIONS',
    'CC',
    'ANTHROPIC_BASE_URL',
    'PYTHONPATH',
  ])
    expect(await said({ variables: [{ name, value: 'x' }] })).toBe('An SDK cannot set this variable.');
  expect(await said({ variables: [{ name: 'A B', value: 'x' }] })).toContain('NAME=value');

  expect((await call('POST', 'custom-sdks', sdk)).status).toBe(200);
  expect(await said({})).toContain('already');
  expect(await said({ name: 'Other' })).toBe('Another SDK sets CHIP_HOME already.');
  expect(CustomSdkInput.parse({ ...sdk, programs: './usr/bin/' }).programs).toBe('usr/bin');
});

it("shows an agent's suggestion until a person adds or dismisses it", async () => {
  const suggest = (name: string, url = sdk.url) =>
    execFileSync(command, ['suggest', name, url, sdk.sha256, 'bin', 'CHIP_HOME={folder}/lib']);
  suggest(sdk.name);
  suggest('Second');
  expect(() =>
    execFileSync(command, ['suggest', 'Third', sdk.url, sdk.sha256, 'bin', 'none'], { stdio: 'pipe' }),
  ).toThrow('NAME=value');
  suggest('Not allowed', 'http://example.com/a.zip');
  writeFileSync(path.join(tools, 'sdk/custom/.suggested/broken.json'), '{');
  const names = async () => (await call('GET', 'status')).body.suggestedSdks.map(({ name }) => name);
  expect((await call('GET', 'status')).body.suggestedSdks[0]).toEqual(sdk);
  expect(await names()).toEqual(['Chip Tools 1.0', 'Second']);
  expect(await row()).toBeUndefined();

  await call('POST', 'custom-sdks', sdk);
  expect(await names()).toEqual(['Second']);
  expect((await call('DELETE', 'suggested-sdks/second')).status).toBe(200);
  expect(await names()).toEqual([]);
}, 20_000);
