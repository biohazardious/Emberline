import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { type ComposeValuesResponse, missingComposeValueNames } from '@emberline/protocol';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  type ExecRequest,
  type ExecResult,
  localCommandExecutor,
  RUNNER_BIN,
  setCommandExecutor,
} from './command-exec.js';
import { DEFAULT_COMPOSE_PREVIEW_TIMING, runComposePreview } from './docker/compose-preview.js';
import { composeValuesEnv, missingComposeValues } from './docker/compose-values.js';
import { forgetUnreadableSecrets, unreadableSecrets } from './secrets/startup.js';
import { authHeaders, createTestApp, setupAndLogin, type TestApp } from './test-utils.js';

const HINT = 'Set RELAY_TOKEN to a strong random secret before starting the relay';
/** As Docker Compose 5.8 prints it. */
const missingLine = (name: string, hint = '') =>
  `error while interpolating services.relay.environment.${name}: required variable ${name} is missing a value${hint && `: ${hint}`}\n`;
const result = (over: Partial<ExecResult> = {}): ExecResult => ({
  exitCode: 0,
  signal: null,
  stdout: '',
  stderr: '',
  timedOut: false,
  truncated: false,
  ...over,
});

let t: TestApp;
let cookie: string;
let project: { id: string; path: string };
let requests: ExecRequest[];

/** `docker compose config` for a file that requires RELAY_TOKEN and DB_NAME. */
function compose(request: ExecRequest): ExecResult {
  requests.push(request);
  const stderr =
    (request.env?.RELAY_TOKEN ? '' : missingLine('RELAY_TOKEN', HINT)) +
    (request.env?.DB_NAME ? '' : missingLine('DB_NAME'));
  return stderr
    ? result({ exitCode: 1, stderr })
    : result({ stdout: JSON.stringify({ services: { relay: { ports: [{ target: 80 }] } } }) });
}

beforeEach(async () => {
  requests = [];
  setCommandExecutor(async (request) => {
    if (request.file === RUNNER_BIN.docker && request.args[0] === 'version')
      return result({ stdout: '"29.8.2"\n' });
    if (request.args.includes('config') && request.args.includes('compose')) return compose(request);
    return localCommandExecutor(request);
  });
  t = await createTestApp({ dockerHost: 'tcp://docker:2376' });
  await t.runs.docker.probe();
  cookie = await setupAndLogin(t.app);
  project = (await api('POST', '/api/projects', { name: 'Desk', initGit: false })).json().project;
  const git = (...a: string[]) => execFileSync('git', ['-C', project.path, ...a]);
  git('init', '-q', '-b', 'main');
  writeFileSync(path.join(project.path, 'compose.yaml'), 'services:\n  relay:\n    image: relay\n');
  git('add', '-A');
  git('-c', 'user.email=t@example.com', '-c', 'user.name=t', 'commit', '-q', '-m', 'init');
});
afterEach(async () => {
  setCommandExecutor(localCommandExecutor);
  await t.close();
});

const api = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) =>
  t.app.inject({ method, url, payload, headers: authHeaders(cookie) });
const base = () => `/api/projects/${project.id}/container-preview`;
const put = (values: { name: string; value: string }[]) => api('PUT', `${base()}/values`, { values });
const TOKEN = 'a-long-test-token-1234';

describe('values for the containers', () => {
  it('names what the compose file requires, takes it, and the preview can be set up', async () => {
    const before = (await api('GET', `${base()}/values`)).json() as ComposeValuesResponse;
    expect(before).toEqual({
      file: 'compose.yaml',
      saved: [],
      missing: [
        { name: 'RELAY_TOKEN', hint: HINT },
        { name: 'DB_NAME', hint: null },
      ],
    });
    const box = (await api('GET', base())).json();
    expect(box).toMatchObject({ available: false, needsValues: true });
    expect(box.reason).toBe('compose.yaml needs values for RELAY_TOKEN, DB_NAME.');
    expect(missingComposeValueNames(box.reason)).toEqual(['RELAY_TOKEN', 'DB_NAME']);
    // The box and the values share one read.
    expect(requests).toHaveLength(1);

    const saved = await put([
      { name: 'RELAY_TOKEN', value: TOKEN },
      { name: 'DB_NAME', value: 'desk' },
    ]);
    expect(saved.json()).toEqual({
      file: 'compose.yaml',
      saved: [
        { name: 'DB_NAME', hasValue: true },
        { name: 'RELAY_TOKEN', hasValue: true },
      ],
      missing: [],
    });
    expect(saved.body).not.toContain(TOKEN);
    expect((await api('GET', base())).json()).toMatchObject({
      available: true,
      services: [{ name: 'relay', ports: [80] }],
    });
    // Never in a command line, a file of the workspace or in plain text in the database.
    expect(JSON.stringify(requests.map((r) => r.args))).not.toContain(TOKEN);
    expect(execFileSync('git', ['-C', project.path, 'status', '--porcelain'], { encoding: 'utf8' })).toBe('');
    const raw = t.db.$client.prepare('select value from compose_values').all() as { value: string }[];
    expect(raw.every((r) => r.value.startsWith('enc:v1:'))).toBe(true);

    expect((await api('DELETE', `${base()}/values/DB_NAME`)).json().missing).toEqual([
      { name: 'DB_NAME', hint: null },
    ]);
    expect((await api('DELETE', `${base()}/values/DB_NAME`)).statusCode).toBe(404);
  });

  it('refuses names that steer Docker or Emberline, and values of several lines', async () => {
    for (const name of [
      'DOCKER_HOST',
      'COMPOSE_FILE',
      'EMBERLINE_COMPOSE_OVERRIDE',
      'PATH',
      'LD_PRELOAD',
      'A-B',
    ])
      expect((await put([{ name, value: 'x' }])).statusCode, name).toBe(400);
    expect((await put([{ name: 'A', value: 'x\ny' }])).statusCode).toBe(400);
    expect((await api('PUT', '/api/projects/none/container-preview/values', {})).statusCode).toBe(404);
  });

  it('asks again for a value whose secrets key was lost', async () => {
    await put([{ name: 'RELAY_TOKEN', value: TOKEN }]);
    const other = randomBytes(32);
    expect(unreadableSecrets(t.db.$client, other)).toContain('container value RELAY_TOKEN (project desk)');
    forgetUnreadableSecrets(t.db.$client, other);
    // The empty value is sealed with the other key: this app's key cannot open it, so only the row is checked.
    expect(t.db.$client.prepare('select name from compose_values').all()).toEqual([{ name: 'RELAY_TOKEN' }]);
    expect(unreadableSecrets(t.db.$client, other)).toEqual([]);
  });

  it('goes with its project', async () => {
    await put([{ name: 'RELAY_TOKEN', value: TOKEN }]);
    expect(composeValuesEnv(t.db, project.id)).toEqual({ RELAY_TOKEN: TOKEN });
    t.db.$client.prepare('delete from projects where id = ?').run(project.id);
    expect(composeValuesEnv(t.db, project.id)).toEqual({});
  });
});

describe('a preview start', () => {
  const start = (values: Record<string, string>) =>
    runComposePreview(
      {
        worktreePath: '/w',
        project: 'emberline-12345678-preview',
        file: 'compose.yaml',
        service: 'relay',
        containerPort: 80,
        hostPort: 4400,
        engineHost: 'docker',
        env: { DOCKER_HOST: 'tcp://docker:2376' },
        values,
        limits: { cpus: 1, memoryMb: 512, memoryMaxMb: 1024 } as never,
      },
      DEFAULT_COMPOSE_PREVIEW_TIMING,
      { execId: 'x', cancelled: () => false, reallocate: async () => 4401 },
    );

  it('names the missing value instead of quoting compose', async () => {
    expect(await start({ DB_NAME: 'desk' })).toEqual({
      ok: false,
      error: 'compose.yaml needs a value for RELAY_TOKEN.',
      logs: null,
    });
  });

  it('passes the values to compose and hides them in what it prints', async () => {
    const env: ExecRequest['env'][] = [];
    setCommandExecutor(async (request) => {
      env.push(request.env);
      return result({ exitCode: 1, stderr: `invalid value ${TOKEN} on port 8080\n` });
    });
    const outcome = await start({ RELAY_TOKEN: TOKEN, PORT_NO: '8080', DOCKER_HOST: 'tcp://elsewhere' });
    expect(env[0]).toMatchObject({ RELAY_TOKEN: TOKEN, DOCKER_HOST: 'tcp://docker:2376' });
    expect(outcome).toMatchObject({ logs: 'invalid value [password] on port 8080' });
  });
});

describe('missingComposeValues', () => {
  it('reads older one-line errors and names each variable once', () => {
    expect(missingComposeValues(missingLine('A', 'why') + missingLine('A') + missingLine('B'))).toEqual([
      { name: 'A', hint: 'why' },
      { name: 'B', hint: null },
    ]);
    expect(missingComposeValues('yaml: line 2: did not find expected key')).toEqual([]);
  });
});
