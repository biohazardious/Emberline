// @vitest-environment happy-dom
import type { EndpointModel, ModelEndpoint, Project } from '@emberline/protocol';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as ApiModule from './api';
import { api } from './api';
import { LocalOnlySection } from './components/projectSettings/LocalOnlySection';
import { LocalModelsSection } from './components/settings/local/LocalModelsSection';
import { apiRoutes, cleanup, click, getButton, queryButton, renderDom, typeInto, waitFor } from './domRender';
import { contextText, contextTooSmall, localUsage, modelSummary, runsOn, switchedFrom } from './localModels';
import { statusLine } from './runStatus';
import { testRun } from './testRun';
import { testStatus } from './testStatus';

vi.mock('./api', async (original) => ({ ...(await original<typeof ApiModule>()), api: vi.fn() }));

const coder: EndpointModel = {
  name: 'qwen3-coder:30b',
  contextTokens: 131_072,
  contextLoaded: true,
  toolApis: ['chat', 'responses', 'messages'],
};
const server = (patch: Partial<ModelEndpoint> = {}): ModelEndpoint => ({
  id: 'desk',
  name: 'Desk',
  kind: 'ollama',
  baseUrl: 'http://192.168.1.20:11434',
  keyConfigured: false,
  apis: ['chat', 'responses', 'messages'],
  models: [coder],
  maxParallel: 1,
  lastCheck: { at: new Date().toISOString(), reachable: true, problem: null },
  busy: 0,
  ...patch,
});

afterEach(cleanup);
beforeEach(() => {
  vi.mocked(api).mockReset();
});

describe('what is said about a local model', () => {
  it('names the agents that can use it, and marks Claude Code as experimental', () => {
    expect(modelSummary(server(), coder)).toBe(
      'Works with OpenCode, Codex, Aider and Claude Code (experimental).',
    );
    expect(modelSummary(server(), { ...coder, toolApis: [] })).toBe(
      'Cannot edit files with tools, so only Aider can use it.',
    );
    expect(modelSummary(server(), { ...coder, toolApis: null })).toContain('Not checked yet');
  });

  it('says how much context it has and when that is too little', () => {
    expect(contextText(coder)).toBe('131k context');
    expect(contextText({ ...coder, contextLoaded: false })).toBe('Up to 131k context');
    expect(contextText({ ...coder, contextTokens: null })).toBe('Context size not reported');
    expect(contextTooSmall({ ...coder, contextTokens: 32_768 })).toBe(true);
    expect(contextTooSmall(coder)).toBe(false);
  });

  it('says where a run works, that it switched, and what it used', () => {
    const local = testRun('a', {
      agent: 'opencode',
      model: 'local/desk/qwen3-coder:30b',
      routes: [
        { agent: 'codex', model: 'gpt-5', credential: 'login' },
        { agent: 'opencode', model: 'local/desk/qwen3-coder:30b', credential: 'login' },
      ],
      routeIndex: 1,
      telemetry: {
        runId: 'a',
        inputTokens: 12_000,
        cachedTokens: 3_000,
        outputTokens: 800,
        totalTokens: 15_800,
        toolCalls: 3,
        durationSec: 60,
        isEstimated: false,
        tokensPerSecond: 31.27,
      },
    });
    expect(runsOn(local)).toBe('OpenCode, qwen3-coder:30b on your server');
    expect(switchedFrom(local)).toBe(
      'Runs on OpenCode, qwen3-coder:30b on your server, because OpenAI Codex, gpt-5 was not available.',
    );
    expect(switchedFrom({ ...local, routeIndex: 0 })).toBeNull();
    expect(localUsage(local)).toEqual({
      short: '15.0K tokens read · 800 written · 31 per second',
      exact: '15,000 tokens read · 800 written · 31.3 per second',
    });
    expect(localUsage({ ...local, model: 'gpt-5' })).toBeNull();
  });

  it('says what a waiting run waits for', () => {
    expect(statusLine(testStatus({ kind: 'waiting', reason: 'server_busy', detail: 'Desk' }))).toBe(
      'Waits for a place on Desk',
    );
    expect(statusLine(testStatus({ kind: 'waiting', reason: 'server_away' }))).toBe(
      'Model server does not answer, tries again soon',
    );
  });
});

describe('Settings, Local models', () => {
  it('adds a server, tests it and checks its only model without being asked', async () => {
    const calls: [string, string, unknown][] = [];
    let servers: ModelEndpoint[] = [];
    vi.mocked(api).mockImplementation(async (url: string, method = 'GET', body?: unknown) => {
      if (method !== 'GET') calls.push([method, url, body]);
      if (url === '/api/factory/settings') return { defaultAgent: 'claude' } as never;
      if (method === 'POST' && url === '/api/model-endpoints')
        servers = [server({ models: [], apis: [], lastCheck: null })];
      else if (method === 'POST')
        servers = [
          server({
            models: [{ ...coder, toolApis: (body as { model?: string }).model ? coder.toolApis : null }],
          }),
        ];
      return (method === 'GET' ? servers : servers[0]) as never;
    });
    const { container: view } = await renderDom(createElement(LocalModelsSection));
    await waitFor(() => expect(view.textContent).toContain('Address'));
    expect(view.textContent).toContain('never sent there');
    await typeInto(view.querySelector<HTMLInputElement>('input[inputmode="url"]')!, '192.168.1.20:11434');
    await click(getButton('Add and test'));
    await waitFor(() => expect(view.textContent).toContain('Claude Code (experimental)'));
    expect(calls).toEqual([
      [
        'POST',
        '/api/model-endpoints',
        { name: 'Ollama', kind: 'ollama', baseUrl: '192.168.1.20:11434', maxParallel: 1 },
      ],
      ['POST', '/api/model-endpoints/desk/test', {}],
      ['POST', '/api/model-endpoints/desk/test', { model: 'qwen3-coder:30b' }],
    ]);
    await click(getButton('Use local models for new tasks'));
    expect(calls.at(-1)).toEqual(['PATCH', '/api/factory/settings', { defaultAgent: 'opencode' }]);
  });

  it('shows what is wrong with a server and does not offer it for new tasks', async () => {
    vi.mocked(api).mockImplementation(
      apiRoutes({
        'GET /api/factory/settings': () => ({ defaultAgent: 'claude' }),
        'GET /api/model-endpoints': () => [
          server({
            models: [],
            lastCheck: {
              at: new Date().toISOString(),
              reachable: false,
              problem: 'Nothing listens on that port.',
            },
          }),
        ],
      }),
    );
    const { container: view } = await renderDom(createElement(LocalModelsSection));
    await waitFor(() =>
      expect(view.querySelector('[role="alert"]')?.textContent).toContain('Nothing listens'),
    );
    expect(view.textContent).toContain('Did not answer');
    expect(queryButton('Use local models for new tasks')).toBeNull();
  });
});

describe('a project that uses only local models', () => {
  it('is one switch that says what it does not promise', async () => {
    let localOnly = false;
    const patches: unknown[] = [];
    vi.mocked(api).mockImplementation(async (url: string, method = 'GET', body?: unknown) => {
      if (method === 'PATCH') {
        patches.push(body);
        localOnly = (body as { localOnly: boolean }).localOnly;
      }
      return (url === '/api/model-endpoints' ? [] : { localOnly }) as never;
    });
    const { container: view } = await renderDom(
      createElement(LocalOnlySection, { project: { id: 'p1' } as Project }),
    );
    const toggle = () => view.querySelector<HTMLButtonElement>('[role="switch"]')!;
    await waitFor(() => expect(toggle().disabled).toBe(false));
    await click(toggle());
    await waitFor(() => expect(toggle().getAttribute('aria-checked')).toBe('true'));
    expect(patches).toEqual([{ localOnly: true }]);
    expect(view.textContent).toContain('not a network block');
    expect(view.textContent).toContain('No local model is ready');
  });
});
