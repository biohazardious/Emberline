import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { writeProjectSettings } from './db/project-settings.js';
import { confineToReading } from './plan-confine.js';
import { pnpmStoreEnv } from './pnpm-store.js';
import { confineForProjects } from './project-confine.js';
import { projectHome, projectHomeEnv } from './project-home.js';
import { rmTemp } from './test-rm.js';
import { authHeaders, createTestApp, setupAndLogin, type TestApp } from './test-utils.js';

let t: TestApp;
let base: string;
let shop: { id: string; path: string; slug: string };
const root = () => t.config.workspacesDir;
const tools = (...parts: string[]) => path.join(base, 'tools', ...parts);
const runnerHome = (...parts: string[]) => path.join(base, 'runner-home', ...parts);
const home = (...parts: string[]) => path.join(projectHome(root(), shop.id), ...parts);
const KEY = '/run/docker-key';
const confine = (signIn?: 'claude' | 'codex') => confineForProjects(t.db, root(), KEY)(shop.path, signIn)!;
const put = (file: string, text = '') => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
};

beforeEach(async () => {
  t = await createTestApp();
  base = mkdtempSync(path.join(tmpdir(), 'project-home-'));
  vi.stubEnv('EMBERLINE_TOOLS_DIR', tools());
  vi.stubEnv('EMBERLINE_RUNNER_HOME', runnerHome());
  for (const dir of [
    'bin',
    'npm',
    'sdk/flutter',
    'sdk/android',
    'sdk/custom/.suggested',
    'signins/claude',
    'signins/antigravity',
  ])
    mkdirSync(tools(dir), { recursive: true });
  mkdirSync(runnerHome());
  const headers = authHeaders(await setupAndLogin(t.app));
  shop = (
    await t.app.inject({
      method: 'POST',
      url: '/api/projects',
      headers,
      payload: { name: 'Shop', initGit: false },
    })
  ).json().project;
  mkdirSync(shop.path, { recursive: true });
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmTemp(base);
  return t.close();
});

describe("a project's own home", () => {
  it("takes the place of the runner's, whose tools can be read alone", () => {
    const { write, read, closed } = confine('claude');
    expect(write).toEqual(
      expect.arrayContaining([
        home(),
        home('.pnpm-store'),
        tools('sdk/custom/.suggested'),
        tools('signins/claude'),
      ]),
    );
    expect(write).not.toContain(tools('sdk/flutter'));
    expect(read.sort()).toEqual([tools('bin'), tools('npm'), tools('sdk')]);
    expect(closed).toEqual(expect.arrayContaining([tools('signins'), runnerHome(), tools(), KEY]));
    const env = projectHomeEnv(confine(), '/usr/bin');
    expect(env).toMatchObject({ HOME: home(), NPM_CONFIG_PREFIX: home('.npm-global') });
    expect(env.PATH).toBe(`/usr/bin:${home('.npm-global/bin')}:${home('.local/bin')}`);
    expect(readlinkSync(home('.gemini'))).toBe(tools('signins/antigravity/.gemini'));
    expect(confineToReading(confine('claude'), shop.path).write).toContain(home());
  });

  it('is not used by an agent whose sign-in still lies in the home of all', () => {
    const { write, closed } = confine('codex');
    expect(write).not.toContain(home());
    expect(closed).not.toContain(runnerHome());
  });

  it('lets a project that builds with Flutter or for Android change those SDKs', () => {
    put(path.join(shop.path, 'pubspec.yaml'));
    expect(confine().write).toEqual(expect.arrayContaining([tools('sdk/flutter'), tools('sdk/android')]));
  });

  it('finds such an app in any folder of the project, but not in its packages', () => {
    put(path.join(shop.path, 'node_modules/some/pubspec.yaml'));
    put(path.join(shop.path, '.cache/some/pubspec.yaml'));
    expect(confine().write).not.toContain(tools('sdk/flutter'));
    put(path.join(shop.path, 'apps/phone/pubspec.yaml'));
    expect(confine().write).toEqual(expect.arrayContaining([tools('sdk/flutter'), tools('sdk/android')]));
  });

  it('lets a project change an SDK that it asked for, before there is an app', () => {
    put(home('.emberline-sdk/android.used'));
    expect(confine().write).toContain(tools('sdk/android'));
    expect(confine().write).not.toContain(tools('sdk/flutter'));
    put(home('.emberline-sdk/flutter.used'));
    expect(confine().write).toContain(tools('sdk/flutter'));
  });

  it("takes over a newer setting of the runner's home, and neither reads nor writes through a link", () => {
    put(runnerHome('.npmrc'), 'registry=https://a.test/');
    put(path.join(root(), 'secret'), 'secret');
    symlinkSync(path.join(root(), 'secret'), runnerHome('.netrc'));
    confine();
    expect(readFileSync(home('.npmrc'), 'utf8')).toContain('a.test');
    expect(existsSync(home('.netrc'))).toBe(false);
    // The project's own change stays, until a person changes the one for all.
    put(home('.npmrc'), 'registry=https://own.test/');
    confine();
    expect(readFileSync(home('.npmrc'), 'utf8')).toContain('own.test');
    const later = new Date(Date.now() + 60_000);
    put(runnerHome('.npmrc'), 'registry=https://b.test/');
    utimesSync(runnerHome('.npmrc'), later, later);
    put(runnerHome('.m2/settings.xml'), '<settings/>');
    const other = path.join(root(), 'other');
    mkdirSync(other);
    symlinkSync(other, home('.m2'));
    confine();
    expect(readFileSync(home('.npmrc'), 'utf8')).toContain('b.test');
    expect(existsSync(path.join(other, 'settings.xml'))).toBe(false);
  });

  it("stays with pnpm's store of all projects while its packages came from there", () => {
    expect(pnpmStoreEnv(confine(), shop.path)).toEqual({ pnpm_config_store_dir: home('.pnpm-store') });
    const shared = path.join(root(), '.pnpm-store');
    put(path.join(shop.path, 'node_modules/.modules.yaml'), `storeDir: ${shared}/v10\n`);
    expect(pnpmStoreEnv(confine(), shop.path)).toEqual({ pnpm_config_store_dir: shared });
  });

  it('opens the Docker engine only to a project that may use it', () => {
    expect(confine().closed).toContain(KEY);
    writeProjectSettings(t.db, shop.id, { docker: true });
    expect(confine().closed).not.toContain(KEY);
  });
});

it('the emberline-sdk of a project asks core and waits for the answer', () => {
  const sdk = path.resolve(import.meta.dirname, '../../../packages/hook/wrappers/emberline-sdk');
  mkdirSync(home(), { recursive: true });
  const env = { ...process.env, EMBERLINE_PROJECT_HOME: home(), EMBERLINE_TOOLS_DIR: tools() };
  const answer = `until [ -f "$0/.emberline-sdk/java.ask" ]; do sleep 0.1; done; printf '0\\nInstalled java.\\n' >"$0/.emberline-sdk/java.done"`;
  const out = execFileSync('bash', ['-c', `(${answer}) & bash "$1" install java`, home(), sdk], {
    env,
    encoding: 'utf8',
  });
  expect(out).toContain('Installed java.');
  expect(() => execFileSync('bash', [sdk, 'uninstall', 'java'], { env, stdio: 'pipe' })).toThrow(
    /in Settings/,
  );
});

it('the emberline-sdk of a project marks an SDK that changes its own folder, also one that is there', () => {
  const sdk = path.resolve(import.meta.dirname, '../../../packages/hook/wrappers/emberline-sdk');
  const env = { ...process.env, EMBERLINE_PROJECT_HOME: home(), EMBERLINE_TOOLS_DIR: tools() };
  const install = (id: string) => execFileSync('bash', [sdk, 'install', id], { env, encoding: 'utf8' });
  put(tools('sdk/.installed/flutter'), '3.50.4');
  put(tools('sdk/.installed/java'), '25');
  expect(confine().write).not.toContain(tools('sdk/flutter'));
  // The folder can be written here, so nothing has to be said.
  expect(install('flutter')).not.toContain('next start');
  expect(confine().write).toContain(tools('sdk/flutter'));
  rmSync(tools('sdk/flutter'), { recursive: true });
  expect(install('flutter')).toMatch(/is there already[^]*next start/);
  expect(install('java')).not.toContain('next start');
});

it("gives Flutter's own tool a package cache that every project can read, once", () => {
  const sdk = path.resolve(import.meta.dirname, '../../../packages/hook/wrappers/emberline-sdk');
  const settle = () =>
    execFileSync('bash', [sdk, 'settle'], { env: { ...process.env, EMBERLINE_TOOLS_DIR: tools() } });
  const config = tools('sdk/flutter/packages/flutter_tools/.dart_tool/package_config.json');
  settle();
  expect(existsSync(config)).toBe(false);

  put(tools('sdk/.installed/flutter'), '3.50.4');
  put(config, `"pubCache": "file://${home('.pub-cache')}"`);
  put(
    tools('sdk/flutter/bin/flutter'),
    `#!/bin/sh\n[ ! -e "${config}" ] || exit 0\necho "$1 in $PWD" >>"${tools('asked')}"\nprintf '"pubCache": "file://%s"' "$PUB_CACHE" >"${config}"\n`,
  );
  chmodSync(tools('sdk/flutter/bin/flutter'), 0o755);
  settle();
  settle();
  expect(readFileSync(config, 'utf8')).toBe(
    `"pubCache": "file://${tools('sdk/flutter/bin/cache/emberline-pub')}"`,
  );
  expect(readFileSync(tools('asked'), 'utf8')).toMatch(/^create in .+\n$/);
});
