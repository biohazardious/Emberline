// @vitest-environment happy-dom
import { FactorySettings } from '@emberline/protocol';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from './api';
import type * as ApiModule from './api';
import { App } from './App';
import { onOpenAssistantChat } from './assistantChat';
import { apiRoutes, cleanup, click, getButton, queryButton, renderDom, waitFor } from './domRender';
import type * as LiveData from './hooks/liveData';
import { betterDefault, WelcomePage } from './pages/WelcomePage';
import { installDialog, testProject, testRun } from './testRun';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiModule>()),
  api: vi.fn(),
}));
vi.mock('./auth', () => ({
  AuthGate: ({ children }: { children: ReactNode }) => children,
  useAuth: () => ({ logout: () => Promise.resolve() }),
}));
vi.mock('./components/MonacoEditor', () => ({ MonacoEditor: () => null }));
vi.mock('./monaco', () => ({ monacoTheme: () => 'vs' }));
vi.mock('./hooks/liveData', async (importOriginal) => ({
  ...(await importOriginal<typeof LiveData>()),
  LiveEvents: () => null,
}));

type Settings = Partial<FactorySettings>;
const settingsWith = (patch: Settings) => ({ ...FactorySettings.parse({ personaRoutes: {} }), ...patch });
const signedIn = (...ids: string[]) =>
  Object.fromEntries(ids.map((id) => [id, { authenticated: true }])) as unknown as NonNullable<
    FactorySettings['providerAuth']
  >;

let settings: FactorySettings;
let saved: Settings[];
let projects: unknown[];
let runs: unknown[];
let assistant: { enabled: boolean; ready: string[] };
beforeEach(() => {
  installDialog();
  localStorage.clear();
  settings = settingsWith({ enabledProviders: ['claude', 'codex'], defaultAgent: 'claude' });
  saved = [];
  projects = [];
  runs = [];
  assistant = { enabled: true, ready: [] };
  vi.mocked(api).mockImplementation(
    apiRoutes({
      'GET /api/factory/settings': () => settings,
      'PATCH /api/factory/settings': (body: unknown) => {
        saved.push(body as Settings);
        settings = { ...settings, ...(body as Settings) };
        return settings;
      },
      'GET /api/projects': () => projects,
      'GET /api/projects/active': () => ({ activeProjectId: null }),
      'GET /api/runs': () => runs,
      'GET /api/model-endpoints': () => [],
      'GET /api/assistant': () => assistant,
      'GET /api/notices': () => [],
      'GET /api/toolchain/status': () => ({
        tools: ['claude', 'codex', 'copilot'].map((provider) => ({
          provider,
          installed: provider !== 'copilot',
          installing: false,
          lastError: null,
        })),
        sdks: [],
      }),
    }),
  );
});
afterEach(async () => {
  await cleanup();
  vi.mocked(api).mockReset();
});

const onNewProject = vi.fn();
const page = (step: string) =>
  renderDom(createElement(WelcomePage, { theme: 'dark', onChangeTheme: () => undefined, onNewProject }), {
    path: `/welcome?step=${step}`,
  });
const at = () => `${window.location.pathname}${window.location.search}`;

describe('the introduction', () => {
  it('opens by itself on a new install, once', async () => {
    await renderDom(createElement(App), { path: '/' });
    await waitFor(() => expect(at()).toBe('/welcome'));
    await waitFor(() => expect(saved).toEqual([{ introSeen: true }]));
    await cleanup();
    const { container } = await renderDom(createElement(App), { path: '/' });
    await waitFor(() => expect(container.querySelector('.first-steps')).not.toBeNull());
    expect(at()).toBe('/');
  });

  it.each([
    ['a project', () => (projects = [testProject('p1', 'Alpha')])],
    ['a run', () => (runs = [testRun('r1')])],
  ])('leaves an install alone that has %s', async (_, add) => {
    add();
    const { container } = await renderDom(createElement(App), { path: '/' });
    await waitFor(() => expect(container.querySelector('h1')).not.toBeNull());
    await waitFor(() => expect(vi.mocked(api)).toHaveBeenCalledWith('/api/factory/settings'));
    expect(at()).toBe('/');
  });

  it('goes step by step, and Back to the one before', async () => {
    const { container } = await page('how');
    const title = () => container.querySelector('h2')?.textContent;
    expect(title()).toBe('Welcome to Emberline');
    await click(getButton('Next'));
    expect(title()).toBe('What is where');
    await click([...container.querySelectorAll('.welcome-foot a')].find((a) => a.textContent === 'Back')!);
    expect(title()).toBe('Welcome to Emberline');
  });

  it('offers what each agent lacks', async () => {
    settings = { ...settings, providerAuth: signedIn('claude') };
    const { container } = await page('agent');
    const row = (id: string) => container.querySelector(`[data-agent="${id}"]`)!;
    await waitFor(() => expect(queryButton('Sign in', row('codex'))).not.toBeNull());
    expect(queryButton('Install', row('copilot'))).not.toBeNull();
    expect(row('claude').textContent).toContain('Ready');
    expect(queryButton(/./, row('claude'))).toBeNull();
  });

  it('gives new tasks to the agent that is signed in', async () => {
    settings = { ...settings, introSeen: true, providerAuth: signedIn('codex') };
    const { container } = await page('agent');
    await waitFor(() =>
      expect(container.textContent).toContain('gives new tasks to Codex and turns Claude Code off'),
    );
    await click(getButton('Next'));
    await waitFor(() => expect(at()).toBe('/welcome?step=merging'));
    expect(saved).toEqual([{ defaultAgent: 'codex', enabledProviders: ['codex'] }]);
  });

  it('saves who merges finished work', async () => {
    settings = { ...settings, introSeen: true, mergeWhenChecksPass: true };
    const { container } = await page('merging');
    await waitFor(() => expect(container.querySelectorAll('input[type="radio"]')).toHaveLength(2));
    await click(container.querySelectorAll('input[type="radio"]')[0]!);
    await waitFor(() => expect(saved).toEqual([{ mergeWhenChecksPass: false }]));
  });

  it('begins a project with the assistant once an agent can answer, else with the project wizard', async () => {
    const { container } = await page('project');
    await waitFor(() => expect(container.textContent).toContain('No agent is signed in yet.'));
    expect(queryButton('Open chat')).toBeFalsy();
    await click(getButton('Add project'));
    expect(onNewProject).toHaveBeenCalled();
    await cleanup();

    settings = { ...settings, providerAuth: signedIn('claude') };
    assistant = { enabled: true, ready: ['claude'] };
    const opened = vi.fn();
    const stop = onOpenAssistantChat(opened);
    const again = await page('project');
    await waitFor(() => expect(getButton('Open chat')).toBeTruthy());
    expect(again.container.textContent).not.toContain('No agent is signed in yet.');
    await click(getButton('Open chat'));
    expect(opened).toHaveBeenCalled();
    stop();
  });
});

describe('betterDefault', () => {
  it('changes nothing when the chosen agent is ready, or none is', () => {
    const base = { enabledProviders: ['claude' as const, 'codex' as const], defaultAgent: 'claude' as const };
    expect(
      betterDefault(settingsWith({ ...base, providerAuth: signedIn('claude', 'codex') })),
    ).toBeUndefined();
    expect(betterDefault(settingsWith(base))).toBeUndefined();
    expect(betterDefault(settingsWith({ ...base, providerAuth: signedIn('codex') }))).toBe('codex');
  });
});
