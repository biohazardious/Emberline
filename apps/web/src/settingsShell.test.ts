// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FactorySettings } from '@emberline/protocol';
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from './api';
import type * as ApiModule from './api';
import { searchSettings, SETTINGS_SECTIONS } from './components/settings/sections';
import {
  apiRoutes,
  choose,
  cleanup,
  click,
  deferred,
  getButton,
  queryButton,
  renderDom,
  typeInto,
  waitFor,
} from './domRender';
import { SettingsPage } from './pages/SettingsPage';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiModule>()),
  api: vi.fn(),
}));

const HERE = dirname(fileURLToPath(import.meta.url));

function makeSettings(overrides: Partial<FactorySettings> = {}): FactorySettings {
  const defaultChain = [{ agent: 'claude' as const, model: 'opus' as const, credential: 'login' as const }];
  return FactorySettings.parse({
    personaRoutes: {
      product_owner: defaultChain,
      architect: defaultChain,
      ui_ux: defaultChain,
      coder: defaultChain,
      dba: defaultChain,
      qa: defaultChain,
      security: defaultChain,
    },
    ...overrides,
  });
}

function defaultRoutes(
  initial = makeSettings(),
  onPatch?: (body: unknown) => FactorySettings | Promise<FactorySettings>,
) {
  return apiRoutes({
    'GET /api/factory/settings': () => initial,
    'PATCH /api/factory/settings': (body) =>
      onPatch ? onPatch(body) : makeSettings(body as Partial<FactorySettings>),
    'GET /api/toolchain/status': () => ({
      osInfo: 'Linux',
      nodeVersion: 'v22.12.0',
      toolsDir: '/opt/ai-tools',
      tools: [],
      sdks: [],
    }),
    'GET /api/factory/claude-usage': () => ({ authenticated: false }),
    'GET /api/models': () => ({ catalog: {} }),
    'GET /api/scheduler': () => ({
      window: null,
      windows: [],
      queuedRuns: 0,
      activeRuns: 0,
      lanes: [],
    }),
    'GET /api/forge-accounts': () => ({ accounts: [] }),
    'GET /api/notifications/devices': () => ({ publicKey: 'AQID', devices: [] }),
    'GET /api/ssh-key': () => ({ configured: false, publicKey: null, fingerprint: null }),
    'GET /api/ssh-host-keys': () => ({ hosts: [] }),
    'GET /api/updates/status': () => ({
      currentVersion: '0.9.3',
      latestVersion: '0.9.3',
      updateAvailable: false,
      checkedAt: '2026-11-16T00:00:00.000Z',
      channel: 'stable',
      releaseUrl: null,
      releaseNotes: null,
    }),
    'GET /api/auth/session': () => ({ authenticated: true, username: 'admin' }),
  });
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(async () => {
  await cleanup();
  vi.mocked(api).mockReset();
});

const open = (path: string) =>
  renderDom(createElement(SettingsPage, { theme: 'dark', onChangeTheme: () => undefined }), { path });

/** Opens a section with a core that takes changes, and returns what is sent. */
async function editing(tab: string, overrides: Partial<FactorySettings> = {}) {
  let stored = makeSettings(overrides);
  const patches: unknown[] = [];
  vi.mocked(api).mockImplementation(
    defaultRoutes(stored, (body) => {
      patches.push(body);
      stored = { ...stored, ...(body as Partial<FactorySettings>) };
      return stored;
    }),
  );
  const { container } = await open(`/settings?tab=${tab}`);
  await waitFor(() => expect(container.querySelector('.settings-group')).not.toBeNull());
  return { container, patches };
}

const toggle = (root: ParentNode, name: string) =>
  root.querySelector<HTMLButtonElement>(`[role="switch"][aria-label="${name}"]`)!;

describe('the settings page', () => {
  it('lists its sections as Basic and Advanced, and marks the open one', async () => {
    vi.mocked(api).mockImplementation(defaultRoutes());
    const { container } = await open('/settings');
    expect(container.querySelector('h1')?.textContent).toBe('Settings');
    const groups = [...container.querySelectorAll('.settings-nav-list section')].map((group) => [
      group.querySelector('h2')?.textContent,
      ...[...group.querySelectorAll('a')].map(
        (a) => a.querySelector('.settings-nav-label')?.firstChild?.textContent,
      ),
    ]);
    expect(groups).toEqual([
      [
        'Basic',
        'General',
        'Agents',
        'Local models',
        'Assistant',
        'Usage limits',
        'Finished work',
        'Git accounts',
        'Servers',
        'Notifications',
        'Backups',
        'Uploads',
      ],
      [
        'Advanced',
        'Checks and limits',
        'Agent per persona',
        'Tools and skills',
        'Project SDKs',
        'Certificates',
        'Docker',
      ],
    ]);
    expect(
      container.querySelector('[aria-current="page"] .settings-nav-label')?.firstChild?.textContent,
    ).toBe('General');
  });

  it('on a phone titles an open section, and its back button returns to the list', async () => {
    vi.mocked(api).mockImplementation(defaultRoutes());
    const wide = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query.includes('860px'),
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
    try {
      const { container } = await open('/settings?tab=quota&setting=Usage%20limits');
      expect(container.querySelector('h1')?.textContent).toBe('Usage limits');
      await click(container.querySelector('[aria-label="Back to Settings"]')!);
      expect(container.querySelector('h1')?.textContent).toBe('Settings');
      expect(window.location.pathname + window.location.search).toBe('/settings');
    } finally {
      window.matchMedia = wide;
    }
  });

  it.each([
    ['autopilot', 'Finished work'],
    ['automation', 'Finished work'],
    ['providers', 'Agents'],
    ['providers&view=routing', 'Agent per persona'],
    ['providers&view=sdks', 'Project SDKs'],
    ['ssh_key', 'Git accounts'],
    ['updates', 'General'],
    ['account', 'General'],
    ['notifications', 'Notifications'],
    ['backups', 'Backups'],
    ['docker', 'Docker'],
    ['no_such_tab', 'General'],
  ])('opens ?tab=%s at %s, so old links keep working', async (tab, section) => {
    vi.mocked(api).mockImplementation(defaultRoutes());
    const { container } = await open(`/settings?tab=${tab}`);
    expect(container.querySelector('[role="region"]')?.getAttribute('aria-label')).toBe(section);
  });

  it('finds a setting of either level by its name or by another word for it, and goes to it', async () => {
    vi.mocked(api).mockImplementation(defaultRoutes());
    const { container } = await open('/settings');
    const field = container.querySelector<HTMLInputElement>('input[type="search"]')!;
    await typeInto(field, 'secret');
    const hit = [...container.querySelectorAll<HTMLAnchorElement>('.settings-hits a')];
    expect(hit.map((a) => a.textContent)).toEqual(['Look for secretsChecks and limits']);
    await click(hit[0]!);
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Look for secrets'));
    expect(field.value).toBe('');

    expect(searchSettings('ollama').map((h) => h.section.id)).toEqual(['local-models']);
    expect(searchSettings('sign out').map((h) => h.label)).toEqual(['Account']);
    await typeInto(field, 'zeppelin');
    expect(container.querySelector('.settings-hits')?.textContent).toBe('No setting has these words.');
  });

  it('names in its index only what the pages show', async () => {
    for (const id of ['autopilot', 'checks', 'quota', 'providers', 'routing', 'mcp_plugins', 'general']) {
      vi.mocked(api).mockImplementation(
        apiRoutes({
          'GET /api/factory/settings': () => makeSettings(),
          'GET /api/toolchain/status': () => ({
            toolsDir: '',
            osInfo: '',
            nodeVersion: '',
            tools: [],
            sdks: [],
          }),
          'GET /api/factory/claude-usage': () => ({ authenticated: false }),
          'GET /api/models': () => ({ catalog: {} }),
          'GET /api/runs': () => [],
          'GET /api/scheduler': () => ({
            maxConcurrentRuns: 2,
            busy: 0,
            queued: 0,
            rateLimited: 0,
            windows: [],
          }),
          'GET /api/costs': () => ({
            month: '2027-02',
            resetsAt: '2027-03-01T00:00:00.000Z',
            limitUsd: null,
            reached: false,
            paidUsd: 0,
            planUsd: 0,
            agents: [],
            unpriced: [],
            earlier: [],
          }),
          'GET /api/updates': () => ({ config: { autoCheck: true, tokenConfigured: false }, status: null }),
        }),
      );
      const { container, unmount } = await open(`/settings?tab=${id}`);
      for (const { label } of SETTINGS_SECTIONS.find((s) => s.id === id)!.settings) {
        await waitFor(() =>
          expect(container.querySelector('.settings-content')?.textContent).toContain(label),
        );
      }
      await unmount();
    }
  });

  it('saves a switch at once, and only that field', async () => {
    const { container, patches } = await editing('autopilot', { mergeWhenChecksPass: false });
    await click(toggle(container, 'Merge when checks pass'));
    await waitFor(() => expect(patches).toEqual([{ mergeWhenChecksPass: true }]));
    expect(container.querySelector('.settings-saved')?.textContent).toBe('Saved.');
    await waitFor(() =>
      expect(toggle(container, 'Merge when checks pass').getAttribute('aria-checked')).toBe('true'),
    );
  });

  it('moves a switch when it is pressed, and back when it could not be saved', async () => {
    const answer = deferred<FactorySettings>();
    vi.mocked(api).mockImplementation(
      defaultRoutes(makeSettings({ mergeWhenChecksPass: false }), () => answer.promise),
    );
    const { container } = await open('/settings?tab=autopilot');
    const state = () => toggle(container, 'Merge when checks pass')?.getAttribute('aria-checked');
    await waitFor(() => expect(state()).toBe('false'));
    await click(toggle(container, 'Merge when checks pass'));
    await waitFor(() => expect(state()).toBe('true'));
    answer.reject(new Error('core restarting'));
    await waitFor(() => expect(container.textContent).toContain('core restarting'));
    await waitFor(() => expect(state()).toBe('false'));
  });

  const limit = (root: Element) => root.querySelector<HTMLInputElement>('input[type="number"]')!;
  const submit = (root: Element) =>
    act(
      async () =>
        void limit(root).form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })),
    );

  it('keeps a typed number until Save is pressed, and says that it is not saved', async () => {
    const { container, patches } = await editing('checks');
    expect(limit(container).value).toBe('2');
    expect(queryButton('Save', container)).toBeNull();
    await typeInto(limit(container), '4');
    limit(container).dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    expect(getButton('Save', container).type).toBe('submit');
    expect(container.querySelector('.settings-nav-unsaved')?.textContent).toBe('Not saved');
    expect(patches).toEqual([]);
    await submit(container);
    await waitFor(() => expect(patches).toEqual([{ maxParallelTicketsPerProject: 4 }]));
    await waitFor(() => expect(queryButton('Save', container)).toBeNull());
    expect(limit(container).value).toBe('4');
    expect(container.querySelector('.settings-saved')?.textContent).toBe('Saved.');
    expect(container.querySelector('.settings-nav-unsaved')).toBeNull();
  });

  it('has the typed number still after another page, until it is discarded', async () => {
    const first = await editing('checks');
    await typeInto(limit(first.container), '3');
    await cleanup();
    const { container, patches } = await editing('checks');
    expect(limit(container).value).toBe('3');
    await click(getButton('Discard', container));
    expect(limit(container).value).toBe('2');
    expect(queryButton('Discard', container)).toBeNull();
    expect(patches).toEqual([]);
  });

  it('keeps a new MCP server, but not its variables, which may hold a key', async () => {
    const first = await editing('mcp_plugins');
    await click(getButton('Add server', first.container));
    await typeInto(first.container.querySelector<HTMLInputElement>('input[placeholder="Stripe"]')!, 'Shop');
    await typeInto(first.container.querySelector('textarea')!, 'KEY=made-up');
    await cleanup();
    const { container } = await editing('mcp_plugins');
    expect(container.querySelector<HTMLInputElement>('input[placeholder="Stripe"]')!.value).toBe('Shop');
    expect(container.querySelector('textarea')!.value).toBe('');
    await click(getButton('Cancel', container));
  });

  it('keeps what was typed when saving fails, and says why beside Save', async () => {
    vi.mocked(api).mockImplementation(
      defaultRoutes(makeSettings(), () => {
        throw new Error('core is not reachable');
      }),
    );
    const { container } = await open('/settings?tab=checks');
    await waitFor(() => expect(limit(container)).not.toBeNull());
    await typeInto(limit(container), '3');
    await submit(container);
    await waitFor(() =>
      expect(container.querySelector('.ui-save-bar')?.textContent).toContain('core is not reachable'),
    );
    expect(limit(container).value).toBe('3');
    await click(getButton('Discard', container));
  });

  it('says why a change was refused and keeps the old value', async () => {
    vi.mocked(api).mockImplementation(
      defaultRoutes(makeSettings({ mergeWhenChecksPass: false }), () => {
        throw new Error('core is not reachable');
      }),
    );
    const { container } = await open('/settings?tab=autopilot');
    await waitFor(() => expect(toggle(container, 'Merge when checks pass')).not.toBeNull());
    await click(toggle(container, 'Merge when checks pass'));
    await waitFor(() =>
      expect(container.querySelector('[role="alert"]')?.textContent).toContain('core is not reachable'),
    );
    expect(toggle(container, 'Merge when checks pass').getAttribute('aria-checked')).toBe('false');
  });

  it('asks one question about limits for new and running tasks', async () => {
    vi.mocked(api).mockImplementation(defaultRoutes());
    const { container, patches } = await editing('quota');
    expect(container.textContent).toContain('Its tasks wait until it resets.');
    expect(container.querySelector('#setting-limit-policy')).toBeNull();
    await click(getButton('Change', container));
    const choice = container.querySelector<HTMLButtonElement>('#setting-limit-policy')!;
    expect(choice.value).toBe('wait');
    await choose(choice, 'fallback');
    await waitFor(() =>
      expect(patches).toEqual([{ quotaPolicy: { newRuns: 'fallback', inFlight: 'fallback' } }]),
    );
  });

  it('keeps edited persona routes while another section is open, and says they are not saved', async () => {
    vi.mocked(api).mockImplementation(defaultRoutes(makeSettings({ enabledProviders: ['claude', 'codex'] })));
    const { container } = await open('/settings?tab=routing');
    await waitFor(() => expect(container.querySelector('[data-persona-row="qa"]')).not.toBeNull());
    await click(getButton('Presets', container));
    await click(container.querySelector<HTMLElement>('[data-setup="quality"]')!);
    await click(getButton('Use this setup', container));
    const link = (name: string) =>
      [...container.querySelectorAll<HTMLAnchorElement>('.settings-nav-list a')].find((a) =>
        a.textContent?.includes(name),
      )!;
    await waitFor(() => expect(link('Agent per persona').textContent).toContain('Not saved'));
    await click(link('General'));
    expect(link('Agent per persona').textContent).toContain('Not saved');
    await click(link('Agent per persona'));
    await click(getButton('Discard', container));
    expect(link('Agent per persona').textContent).not.toContain('Not saved');
  });

  it('writes short labels and one sentence for each setting', async () => {
    for (const tab of ['autopilot', 'checks']) {
      const { container } = await editing(tab);
      for (const el of container.querySelectorAll('.ui-setting-label')) {
        const label = el.textContent!.trim();
        expect(label.split(/\s+/).length, label).toBeLessThanOrEqual(8);
        expect(label).not.toMatch(/[&+(]/);
      }
      for (const el of container.querySelectorAll('.ui-setting-summary')) {
        expect(el.textContent!.trim()).not.toMatch(/[.!?]\s+[A-Z]/);
      }
      await cleanup();
    }
  });

  it('enforces token-only colours and minimum 0.8rem font sizes in the settings styles', () => {
    const css = [
      'ui.css',
      'components/settings/settings-page.css',
      'components/settings/settings-sections.css',
    ]
      .map((file) => readFileSync(resolve(HERE, file), 'utf8'))
      .join('\n');
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);

    const fontSizes = [...css.matchAll(/font-size:\s*([0-9.]+)rem/g)].map((m) => Number(m[1]));
    for (const rem of fontSizes) {
      expect(rem).toBeGreaterThanOrEqual(0.8);
    }
    expect(css).not.toMatch(/font-size:\s*[0-9.]+px/);
  });
});
