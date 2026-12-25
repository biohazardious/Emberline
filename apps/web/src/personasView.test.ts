// @vitest-environment happy-dom
import {
  type AgentId,
  FactorySettings,
  getModelInfoForProvider,
  type Persona,
  type PersonaRouteMap,
  setModelCatalog,
  setPersonas,
} from '@emberline/protocol';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from './api';
import type * as ApiModule from './api';
import { apiRoutes, cleanup, click, getButton, queryButton, renderDom, typeInto, waitFor } from './domRender';
import { keep } from './keptDrafts';
import { SettingsPage } from './pages/SettingsPage';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiModule>()),
  api: vi.fn(),
}));

const auth = (authenticated: boolean) => ({
  authenticated,
  method: 'oauth_cli' as const,
  label: '',
  cliInstalled: true,
  loginCommandHint: '',
});
const signedIn = (...agents: AgentId[]) =>
  Object.fromEntries(
    (['claude', 'antigravity', 'codex', 'copilot', 'aider', 'opencode'] as const).map((id) => [
      id,
      auth(agents.includes(id)),
    ]),
  );
const IDS = ['coder', 'product_owner', 'architect', 'ui_ux', 'dba', 'qa', 'security'];
const makeSettings = (overrides: object = {}) =>
  FactorySettings.parse({
    enabledProviders: ['claude', 'codex'],
    personaRoutes: Object.fromEntries(
      IDS.map((id) => [id, [{ agent: 'claude', model: 'opus', credential: 'login' }]]),
    ),
    providerAuth: signedIn('claude', 'codex'),
    ...overrides,
  });
const docs: Persona = {
  id: 'docs',
  builtIn: false,
  basedOn: 'coder',
  label: 'Docs writer',
  shortLabel: 'DW',
  hint: 'Writes docs',
  instructions: 'Short.',
  strength: 3,
  edited: false,
  removed: false,
  replacedBy: null,
};

beforeEach(() => localStorage.clear());
afterEach(async () => {
  await cleanup();
  keep('settings', null);
  vi.mocked(api).mockReset();
  setPersonas(null);
  setModelCatalog(null);
});

async function open(settings: FactorySettings, routes: Record<string, (body: unknown) => unknown> = {}) {
  vi.mocked(api).mockImplementation(
    apiRoutes({
      'GET /api/factory/settings': () => settings,
      'GET /api/models': () => ({ catalog: {} }),
      ...routes,
    }),
  );
  const { container } = await renderDom(
    createElement(SettingsPage, { theme: 'dark', onChangeTheme: () => undefined }),
    { path: '/settings?tab=routing' },
  );
  await waitFor(() => expect(container.querySelector('[data-persona-row="coder"]')).not.toBeNull());
  return container;
}
const row = (container: HTMLElement, id: string) =>
  container.querySelector<HTMLElement>(`[data-persona-row="${id}"]`);

describe('Settings: agent per persona', () => {
  it('shows a preset before it is used, leaves out what is unticked, and saves only the routes', async () => {
    const patches: Record<string, unknown>[] = [];
    const container = await open(makeSettings(), {
      'PATCH /api/factory/settings': (body) => {
        patches.push(body as Record<string, unknown>);
        return makeSettings(body as object);
      },
    });
    expect(queryButton('Save', container)).toBeNull();
    await click(getButton('Presets', container));
    expect(container.querySelectorAll('.persona-setup')).toHaveLength(6);
    expect(container.querySelector<HTMLButtonElement>('[data-setup="local"]')!.disabled).toBe(true);
    await click(container.querySelector<HTMLElement>('[data-setup="quality"]')!);
    // The first row is the coder: it stays as it is.
    await click(container.querySelector<HTMLElement>('.persona-preview input[type="checkbox"]')!);
    await click(getButton('Use this setup', container));
    expect(patches).toHaveLength(0);
    await click(getButton('Save', container));
    await waitFor(() => expect(patches).toHaveLength(1));
    expect(Object.keys(patches[0]!)).toEqual(['personaRoutes']);
    const routes = patches[0]!.personaRoutes as PersonaRouteMap;
    expect(routes.coder).toHaveLength(1);
    expect(getModelInfoForProvider('claude', routes.ui_ux![0]!.model)?.rank).toBe(5);
    expect(routes.ui_ux![1]?.agent).toBe('codex');
    await waitFor(() => expect(queryButton('Save', container)).toBeNull());
  });

  it('puts a suggestion into the draft with its reasons, and keeps the page when it fails', async () => {
    let fail = true;
    const container = await open(makeSettings(), {
      'POST /api/personas/suggest-setup': (body) => {
        expect(body).toEqual({ wish: '', language: 'en' });
        if (fail) throw new Error('No suggestion came back');
        return {
          by: 'Claude Opus',
          choices: [
            {
              persona: 'qa',
              chain: [{ agent: 'codex', model: 'o3', credential: 'login' }],
              reason: 'Fresh eyes.',
            },
          ],
        };
      },
    });
    await click(getButton('Suggest with AI', container));
    await click(getButton('Suggest', container));
    await waitFor(() => expect(container.textContent).toContain('No suggestion came back'));
    fail = false;
    await click(getButton('Suggest', container));
    await waitFor(() => expect(container.textContent).toContain('Fresh eyes.'));
    expect(container.textContent).toContain('Suggested by Claude Opus');
    await click(getButton('Use this setup', container));
    expect(row(container, 'qa')!.textContent).toContain('Codex');
    expect(getButton('Save', container)).toBeTruthy();
  });

  it('adds a persona and shows it at once', async () => {
    const sent: unknown[] = [];
    const container = await open(makeSettings(), {
      'POST /api/personas': (body) => {
        sent.push(body);
        const before = makeSettings();
        setPersonas(null);
        return {
          ...before,
          personas: [docs],
          personaRoutes: { ...before.personaRoutes, docs: before.personaRoutes.qa },
        };
      },
    });
    await click(getButton('Add persona', container));
    const editor = container.querySelector<HTMLElement>('#persona-editor')!;
    await typeInto(editor.querySelector<HTMLInputElement>('input')!, 'Docs writer');
    await typeInto(editor.querySelector<HTMLTextAreaElement>('textarea')!, 'Short.');
    await click(getButton('Add persona', editor));
    await waitFor(() => expect(row(container, 'docs')).not.toBeNull());
    expect(sent).toEqual([
      { label: 'Docs writer', hint: '', instructions: 'Short.', strength: 4, basedOn: 'coder' },
    ]);
    expect(container.querySelector('#persona-editor')).toBeNull();
    // A persona added elsewhere is no change of the draft.
    expect(queryButton('Save', container)).toBeNull();
  });

  it('never offers to delete the coder, and marks an agent that is not ready', async () => {
    const container = await open(makeSettings({ providerAuth: signedIn('codex') }));
    expect(row(container, 'coder')!.textContent).toContain('Not ready');
    const items = async (id: string) => {
      const trigger = row(container, id)!.querySelector<HTMLElement>('.ui-more-trigger')!;
      await click(trigger);
      const labels = [...container.querySelectorAll('[role="menuitem"]')].map((el) => el.textContent);
      await click(trigger);
      return labels;
    };
    expect(await items('coder')).toEqual(['Edit', 'Duplicate']);
    expect(await items('dba')).toEqual(['Edit', 'Duplicate', 'Delete']);
  });

  it('marks a saved model its agent does not offer, and leaves the choice alone', async () => {
    const settings = makeSettings({
      personaRoutes: {
        ...makeSettings().personaRoutes,
        qa: [{ agent: 'codex', model: 'o3', credential: 'login' }],
      },
    });
    const container = await open(settings);
    setModelCatalog(null, ['codex']);
    await click(row(container, 'qa')!.querySelector<HTMLElement>('.persona-row-controls > button')!);
    expect(row(container, 'qa')!.textContent).toContain('Model not offered');
    expect(row(container, 'qa')!.textContent).toContain('so it uses its default model');
    expect(row(container, 'coder')!.textContent).not.toContain('Model not offered');
  });

  it('turns on taking over after a failure without touching the choice for limits', async () => {
    const patches: unknown[] = [];
    const container = await open(makeSettings(), {
      'PATCH /api/factory/settings': (body) => {
        patches.push(body);
        return makeSettings({ quotaPolicy: { failed: 'fallback' } });
      },
    });
    expect(container.textContent).toContain('The task waits, at a usage limit and after a failure.');
    await click(getButton('Change', container));
    await click(container.querySelector<HTMLElement>('[role="switch"][aria-label="When it fails"]')!);
    await waitFor(() => expect(patches).toEqual([{ quotaPolicy: { failed: 'fallback' } }]));
    // Nobody has a second agent yet, and there is one to add.
    await waitFor(() => expect(getButton('Add fallbacks', container)).toBeTruthy());
  });
});
