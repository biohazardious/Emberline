import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type {
  FactorySettings,
  ModelEndpoint,
  Run,
  RunDetail,
  RunTelemetry,
  StartCheck,
} from '@emberline/protocol';
import { PtydServer } from '@emberline/ptyd/server';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { projectSettings, quotaWindows } from './db/schema.js';
import { runCrossProviderCritic } from './factory/slop-guard.js';
import { localReviewer } from './factory/rival-critic.js';
import { getFactorySettings } from './factory/settings.js';
import { runLocalSuggestion } from './runs/suggest.js';
import { authHeaders, createTestApp, setupAndLogin, type TestApp } from './test-utils.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
interface RecordedRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: { model?: string };
}
interface ModelServer {
  url: string;
  requests: RecordedRequest[];
  mode: { down: boolean; delayMs: number };
  close(): Promise<void>;
}
const { startModelServer, MODEL, WEAK_MODEL } = (await import(
  pathToFileURL(path.join(ROOT, 'e2e/fake-models.mjs')).href
)) as {
  startModelServer(options?: { key?: string }): Promise<ModelServer>;
  MODEL: string;
  WEAK_MODEL: string;
};

/** What only a cloud provider may ever see. */
const CLOUD_SECRETS = {
  ANTHROPIC_API_KEY: 'sk-ant-cloud-secret-000000',
  CLAUDE_CODE_OAUTH_TOKEN: 'oauth-cloud-secret-000000',
  OPENAI_API_KEY: 'sk-openai-cloud-secret-000000',
  GEMINI_API_KEY: 'gemini-cloud-secret-000000',
};

let t: TestApp;
let ptydServer: PtydServer;
let cookie: string;
let models: ModelServer;
let projectId: string;

/** Posts a hook to core as `emberline-hook` does. */
const HOOK = `#!/usr/bin/env node
let raw = '';
process.stdin.on('data', (c) => (raw += c)).on('end', () => fetch(process.env.EMBERLINE_CORE_URL + '/api/internal/hooks', {
  method: 'POST',
  headers: { 'content-type': 'application/json', authorization: 'Bearer ' + process.env.EMBERLINE_HOOK_TOKEN },
  body: JSON.stringify({ runId: process.env.EMBERLINE_RUN_ID, event: process.argv[2], receivedAt: new Date().toISOString(), payload: JSON.parse(raw || '{}') }),
}));
`;
/** A CLI in the cloud: leaves a mark when it is ever started. */
const cloudCli = (dir: string) => `#!/bin/sh\necho "$0 $*" >> "${dir}/cloud-started"\nexit 1\n`;

const api = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
  t.app.inject({ method, url, payload, headers: authHeaders(cookie) });

beforeEach(async () => {
  models = await startModelServer({ key: 'the-servers-key' });
  const home = mkdtempSync(path.join(tmpdir(), 'local-models-home-'));
  t = await createTestApp({ transcriptsDir: path.join(home, '.claude/projects') }, { screenSettleMs: 10 });
  const write = (name: string, text: string) => {
    const file = path.join(t.dir, name);
    writeFileSync(file, text, { mode: 0o755 });
    return file;
  };
  vi.stubEnv('EMBERLINE_OPENCODE_COMMAND', path.join(ROOT, 'e2e/fake-opencode.mjs'));
  vi.stubEnv('EMBERLINE_CLAUDE_COMMAND', write('claude', cloudCli(t.dir)));
  vi.stubEnv('PATH', `${path.join(ROOT, 'packages/adapter-opencode/runner')}:${process.env.PATH}`);
  vi.stubEnv('HOME', home);
  // Logged in to every provider, as the runner of a person who uses them all is.
  for (const [name, value] of Object.entries(CLOUD_SECRETS)) vi.stubEnv(name, value);
  t.config.claudeCommand = path.join(t.dir, 'claude');
  t.config.hookCommand = write('hook', HOOK);
  ptydServer = new PtydServer({ socketPath: t.config.ptydSocket });
  await ptydServer.listen();
  t.ptyd.start();
  await t.ptyd.waitUntilConnected();
  t.config.hookUrl = await t.app.listen({ port: 0, host: '127.0.0.1' });
  cookie = await setupAndLogin(t.app);
  await api('PATCH', '/api/factory/settings', { anthropicApiKey: CLOUD_SECRETS.ANTHROPIC_API_KEY });
  projectId = (await api('POST', '/api/projects', { name: 'Local' })).json().project.id;
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await ptydServer.close();
  await t.close();
  await models.close();
});

async function connect(patch: object = {}): Promise<ModelEndpoint> {
  const made = await api('POST', '/api/model-endpoints', {
    name: 'Desk',
    kind: 'ollama',
    baseUrl: models.url,
    apiKey: 'the-servers-key',
    ...patch,
  });
  expect(made.statusCode).toBe(201);
  const { id } = made.json<ModelEndpoint>();
  return (await api('POST', `/api/model-endpoints/${id}/test`, { model: MODEL })).json();
}
const start = async (body: object = {}) =>
  api('POST', '/api/runs', { projectId, prompt: 'Add a file [e2e:work]', permissionMode: 'auto', ...body });
const run = async (id: string): Promise<RunDetail> => (await api('GET', `/api/runs/${id}`)).json();
const onDesk = { agent: 'opencode', model: `local/desk/${MODEL}` };
const localOnly = (value = true) => api('PATCH', `/api/projects/${projectId}/settings`, { localOnly: value });
const cloudStarted = () => existsSync(path.join(t.dir, 'cloud-started'));

/** Nothing the server was sent holds a login or a key of a provider, and every request names its model. */
function expectOnlyLocal(): void {
  const sent = JSON.stringify(models.requests);
  for (const secret of Object.values(CLOUD_SECRETS)) expect(sent).not.toContain(secret);
  for (const { body, headers } of models.requests.filter((r) => r.url.startsWith('/v1/chat'))) {
    if (body.model) expect([MODEL, WEAK_MODEL]).toContain(body.model);
    expect(headers.authorization).toBe('Bearer the-servers-key');
  }
  expect(cloudStarted()).toBe(false);
}

describe('a model server', () => {
  it('is tested from where the agents run: models, APIs, context and a tool call', async () => {
    const desk = await connect();
    expect(desk).toMatchObject({
      id: 'desk',
      keyConfigured: true,
      apis: ['chat', 'responses', 'messages'],
      lastCheck: { reachable: true, problem: null },
    });
    expect(desk.models).toEqual([
      {
        name: MODEL,
        contextTokens: 65_536,
        contextLoaded: false,
        toolApis: ['chat', 'responses', 'messages'],
      },
      { name: WEAK_MODEL, contextTokens: 8_192, contextLoaded: false, toolApis: null },
    ]);
    expect(JSON.stringify(desk)).not.toContain('the-servers-key');
    const weak = (await api('POST', '/api/model-endpoints/desk/test', { model: WEAK_MODEL })).json();
    expect(weak.lastCheck.problem).toContain('did not call a tool');
    // Only what can edit files is offered, and Aider needs no tools for that.
    const { catalog } = (await api('GET', '/api/models')).json();
    const offered = (agent: string) =>
      catalog[agent].models
        .filter((m: { source: string }) => m.source === 'local')
        .map((m: { id: string }) => m.id);
    expect(offered('opencode')).toEqual([`local/desk/${MODEL}`]);
    expect(offered('aider')).toEqual([`local/desk/${MODEL}`, `local/desk/${WEAK_MODEL}`]);
    expect(offered('antigravity')).toEqual([]);
  });

  it('reads the context a llama.cpp router runs each model with, not the most the model was trained for', async () => {
    let loaded = false;
    const trained = { n_ctx_train: 1_048_576 };
    const router = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (chunk) => (raw += chunk));
      req.on('end', () => {
        const model = raw ? (JSON.parse(raw) as { model?: string }).model : undefined;
        if (model) loaded = true;
        const starts = (value: string, ...args: string[]) => ({
          status: { value, args: ['llama-server', ...args] },
        });
        const answer =
          req.url === '/props'
            ? { role: 'router', default_generation_settings: { params: null, n_ctx: 0 } }
            : req.url === '/v1/models'
              ? {
                  data: [
                    loaded
                      ? { id: 'coder', ...starts('loaded'), meta: { n_ctx: 65_536, ...trained } }
                      : { id: 'coder', ...starts('unloaded') },
                    {
                      id: 'large',
                      ...starts('sleeping', '--ctx-size', '262144', '--parallel', '1'),
                      meta: trained,
                    },
                    { id: 'shared', ...starts('unloaded', '-c', '131072', '-np', '2') },
                    { id: 'unknown', ...starts('unloaded') },
                  ],
                }
              : { choices: [{ message: { tool_calls: [{ id: '1' }] } }] };
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(answer));
      });
    });
    await new Promise<void>((done) => router.listen(0, '127.0.0.1', done));
    try {
      const baseUrl = `http://127.0.0.1:${(router.address() as AddressInfo).port}`;
      await api('POST', '/api/model-endpoints', { name: 'Router', kind: 'llamacpp', baseUrl });
      const sizes = (e: ModelEndpoint) => e.models.map((m) => [m.name, m.contextTokens]);
      const found = await api('POST', '/api/model-endpoints/router/test');
      expect(sizes(found.json())).toEqual([
        ['coder', null],
        ['large', 262_144],
        ['shared', 65_536],
        ['unknown', null],
      ]);
      const checked = await api('POST', '/api/model-endpoints/router/test', { model: 'coder' });
      expect(sizes(checked.json())[0]).toEqual(['coder', 65_536]);
    } finally {
      router.close();
    }
  });

  it('says what is wrong in words a person can act on', async () => {
    const wrongKey = await connect({ apiKey: 'nope' });
    expect(wrongKey.lastCheck?.problem).toBe('The server refuses the key. Check it and save it again.');
    await models.close();
    const gone = (await api('POST', '/api/model-endpoints/desk/test', {})).json<ModelEndpoint>();
    expect(gone.lastCheck?.problem).toContain('localhost is the container itself');
  });

  it.each([
    ['http://169.254.169.254/', 'cloud metadata'],
    ['http://core:7420', "Emberline's own service"],
    ['file:///etc/passwd', 'another scheme'],
    ['http://user:pw@192.168.1.20:11434', 'a login in the address'],
  ])('refuses %s (%s)', async (baseUrl) => {
    const res = await api('POST', '/api/model-endpoints', { name: 'x', kind: 'custom', baseUrl });
    expect(res.statusCode).toBe(400);
  });

  it('is only for the signed-in user', async () => {
    expect((await t.app.inject({ method: 'GET', url: '/api/model-endpoints' })).statusCode).toBe(401);
  });

  it('switches OpenCode on with the first server only, and can take all new tasks', async () => {
    const enabled = async () =>
      (await api('GET', '/api/factory/settings')).json<FactorySettings>().enabledProviders;
    await connect();
    expect(await enabled()).toContain('opencode');
    await api('PATCH', '/api/factory/settings', { enabledProviders: ['claude', 'codex'] });
    await connect({ name: 'Attic' });
    expect(await enabled()).not.toContain('opencode');

    await api('PATCH', '/api/factory/settings', { enabledProviders: ['claude', 'codex', 'opencode'] });
    const own = [{ agent: 'codex', model: 'auto', credential: 'login' }];
    await api('PATCH', '/api/factory/settings', { personaRoutes: { qa: own } });
    const saved = (
      await api('PATCH', '/api/factory/settings', { defaultAgent: 'opencode' })
    ).json<FactorySettings>();
    // The personas that followed the default agent follow the new one; one set to another agent stays.
    expect(saved.personaRoutes.coder![0]).toMatchObject({ agent: 'opencode', model: 'auto' });
    expect(saved.personaRoutes.qa).toEqual(own);
    const { route, problem } = (
      await api('GET', `/api/start-check?persona=coder&projectId=${projectId}`)
    ).json();
    expect(route).toMatchObject(onDesk);
    expect(problem?.kind).not.toBe('no_local_model');
  });

  it('keeps its key sealed at rest', async () => {
    await connect();
    const raw = t.db.$client.prepare('select api_key from model_endpoints').get() as { api_key: string };
    expect(raw.api_key).not.toContain('the-servers-key');
  });
});

describe('a run on a model server', () => {
  it('does the work there, and no login or cloud key goes with it', async () => {
    await connect();
    const res = await start(onDesk);
    expect(res.statusCode).toBe(201);
    const { id } = res.json<Run>();
    await expect.poll(async () => (await run(id)).state, { timeout: 15_000 }).toBe('done');
    const done = await run(id);
    expect(readFileSync(path.join(done.worktreePath, 'local.txt'), 'utf8')).toBe('made on your own server\n');
    expectOnlyLocal();
    const timeline = (await api('GET', `/api/runs/${id}/timeline`)).json();
    expect(timeline).toMatchObject({
      source: 'log',
      turns: [{ answer: 'Done on your own server.', steps: [{ kind: 'edit', text: 'local.txt' }] }],
    });
    const telemetry = (await api('GET', `/api/runs/${id}/telemetry`)).json<RunTelemetry>();
    expect(telemetry).toMatchObject({ inputTokens: 800, outputTokens: 100, isEstimated: false });
    expect(telemetry.tokensPerSecond).toBeGreaterThan(0);
  }, 30_000);

  it('has places of its own: a full Emberline does not hold it up, and one server takes one run', async () => {
    await connect();
    models.mode.delayMs = 1_500;
    const first = (await start(onDesk)).json<Run>();
    const second = (await start(onDesk)).json<Run>();
    await expect.poll(async () => (await run(first.id)).state, { timeout: 5_000 }).toBe('working');
    expect(await run(second.id)).toMatchObject({
      state: 'queued',
      status: { kind: 'waiting', reason: 'server_busy', detail: 'Desk' },
    });
    expect((await api('GET', '/api/scheduler')).json().busy).toBe(0);
    await expect.poll(async () => (await run(second.id)).state, { timeout: 20_000 }).toBe('done');
  }, 40_000);

  it('waits while the server is away, says why, and starts when it is back', async () => {
    await connect();
    models.mode.down = true;
    const { id } = (await start(onDesk)).json<Run>();
    await expect
      .poll(() => t.db.select().from(quotaWindows).where(eq(quotaWindows.agent, 'endpoint')).get()?.message, {
        timeout: 10_000,
      })
      .toContain('Desk cannot be used');
    const waiting = await run(id);
    expect(waiting).toMatchObject({ state: 'queued', status: { kind: 'waiting', reason: 'server_away' } });
    expect(waiting.status.detail).toContain('Desk cannot be used');
    expect(waiting.status.until).not.toBeNull();
    models.mode.down = false;
    await t.scheduler.resumeNow();
    await expect.poll(async () => (await run(id)).state, { timeout: 15_000 }).toBe('done');
  }, 30_000);

  it('never starts on another model when its own is gone', async () => {
    await connect();
    const gone = await start({ agent: 'claude', model: 'local/desk/no-such-model' });
    // Refused at once, or failed with the reason; never started in the cloud.
    if (gone.statusCode === 201) {
      const { id } = gone.json<Run>();
      await expect.poll(async () => (await run(id)).state).toBe('failed');
    } else expect(gone.statusCode).toBe(400);
    expect(cloudStarted()).toBe(false);
  });

  it('takes over from a cloud agent only when the chain says so, and the run shows it', async () => {
    await connect();
    const settings = (await api('GET', '/api/factory/settings')).json();
    expect(JSON.stringify(settings.personaRoutes)).not.toContain('local/');
    await api('PATCH', '/api/factory/settings', {
      enabledProviders: ['claude', 'opencode'],
      personaRoutes: {
        coder: [
          { agent: 'claude', model: 'opus', credential: 'login' },
          { agent: 'opencode', model: onDesk.model, credential: 'login' },
        ],
      },
      quotaPolicy: { newRuns: 'fallback', inFlight: 'fallback' },
    });
    t.db
      .insert(quotaWindows)
      .values({
        id: 'w',
        agent: 'claude',
        credential: 'login',
        pool: '*',
        exhaustedAt: new Date(),
        resumeAt: new Date(Date.now() + 3_600_000),
        source: 'hook',
      })
      .run();
    const { id } = (await start()).json<Run>();
    await expect.poll(async () => (await run(id)).state, { timeout: 15_000 }).toBe('done');
    const moved = await run(id);
    expect(moved).toMatchObject({ agent: 'opencode', model: onDesk.model });
    expect(moved.events.find((e) => e.type === 'route_bound')?.payload).toMatchObject({
      message: `Starting on opencode (${MODEL}) because the agent chosen first cannot take work now`,
    });
    expectOnlyLocal();
  }, 30_000);
});

describe('a project that uses only local models', () => {
  it('refuses to start without one, and refuses a cloud agent someone picks', async () => {
    expect((await localOnly()).json()).toMatchObject({ localOnly: true });
    const none = await start();
    expect([none.statusCode, none.json().error]).toEqual([409, 'local_only']);
    const check = (await api('GET', `/api/start-check?projectId=${projectId}`)).json<StartCheck>();
    expect(check.problem).toEqual({ kind: 'no_local_model', localOnly: true });
    await connect();
    const picked = await start({ agent: 'claude' });
    expect([picked.statusCode, picked.json().error]).toEqual([409, 'local_only']);
    expect(cloudStarted()).toBe(false);
  });

  it('runs a task, its review and a suggested answer without the cloud', async () => {
    await connect();
    await localOnly();
    const { id, agent, model } = (await start()).json<Run>();
    expect({ agent, model }).toEqual(onDesk);
    await expect.poll(async () => (await run(id)).state, { timeout: 15_000 }).toBe('done');
    const done = await run(id);
    const review = await runCrossProviderCritic({
      run: done,
      workspacePath: done.worktreePath,
      settings: getFactorySettings(t.db),
      local: localReviewer(t.db, done),
    });
    expect(review).toMatchObject({ reviewSource: 'rival', verdict: 'PASS' });
    expect(review.summary).toContain(`${MODEL} review: Reviewed on your own server.`);
    expect(
      await runLocalSuggestion(t.db, { cwd: done.worktreePath, prompt: 'What now?', preferred: done.model }),
    ).toBe('Use the local answer.');
    // The person cannot hand the run to a cloud agent either.
    const move = await api('POST', `/api/runs/${id}/handoff`, { route: { agent: 'claude', model: 'opus' } });
    expect(move.statusCode).toBe(409);
    expectOnlyLocal();
  }, 40_000);

  it('stays local when the setting cannot be read, and when it is turned on after a run was queued', async () => {
    await connect();
    t.db
      .insert(projectSettings)
      .values({ projectId, settings: { localOnly: 'perhaps' } })
      .onConflictDoUpdate({ target: projectSettings.projectId, set: { settings: { localOnly: 'perhaps' } } })
      .run();
    expect((await start({ agent: 'claude' })).statusCode).toBe(409);
    await localOnly(false);
    await api('PATCH', '/api/scheduler', { maxConcurrentRuns: 1 });
    t.db
      .insert(quotaWindows)
      .values({
        id: 'w',
        agent: 'claude',
        credential: 'login',
        pool: '*',
        exhaustedAt: new Date(),
        resumeAt: new Date(Date.now() + 3_600_000),
        source: 'hook',
      })
      .run();
    const queued = (await start({ agent: 'claude' })).json<Run>();
    await localOnly();
    expect((await run(queued.id)).state).toBe('queued');
    await t.runs.launch(queued.id);
    expect(await run(queued.id)).toMatchObject({ state: 'failed' });
    expect(cloudStarted()).toBe(false);
  });
});
