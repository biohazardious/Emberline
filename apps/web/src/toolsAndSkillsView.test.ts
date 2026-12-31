// @vitest-environment happy-dom
import { FactorySettings, type McpServerEntry, type SkillPluginEntry } from '@emberline/protocol';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from './api';
import type * as ApiModule from './api';
import { apiRoutes, cleanup, click, getButton, renderDom, typeInto, waitFor, choose } from './domRender';
import { keep } from './keptDrafts';
import { SettingsPage } from './pages/SettingsPage';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiModule>()),
  api: vi.fn(),
}));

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

beforeEach(() => {
  localStorage.clear();
});

afterEach(async () => {
  await cleanup();
  keep('settings', null);
  vi.mocked(api).mockReset();
});

describe('Settings, Tools and skills', () => {
  it('adds, edits, enables, disables and removes MCP servers and skills and saves the updated registry', async () => {
    const savedPatches: Record<string, unknown>[] = [];
    const initial = makeSettings();

    vi.mocked(api).mockImplementation(
      apiRoutes({
        'GET /api/factory/settings': () => initial,
        'PATCH /api/factory/settings': (body) => {
          const patch = body as Record<string, unknown>;
          savedPatches.push(patch);
          return makeSettings(patch as Partial<FactorySettings>);
        },
      }),
    );

    const view = await renderDom(
      createElement(SettingsPage, { theme: 'dark', onChangeTheme: () => undefined }),
      { path: '/settings?tab=mcp_plugins' },
    );

    await waitFor(() => expect(view.container.textContent).toContain('1 of 4 on'));
    expect(view.container.textContent).toContain('Skills');
    expect(view.container.textContent).toContain('4 of 4 on');

    // Toggle Context7 MCP server on
    const context7Switch = view.container.querySelector<HTMLButtonElement>(
      'button[role="switch"][aria-label="Enable Context7 Live Library Docs"]',
    )!;
    expect(context7Switch.getAttribute('aria-checked')).toBe('false');
    await click(context7Switch);
    expect(context7Switch.getAttribute('aria-checked')).toBe('true');
    expect(view.container.textContent).toContain('2 of 4 on');

    // Open Details on Playwright MCP server and edit command, args, env, and persona scope
    const firstDisclosure = view.container.querySelector<HTMLButtonElement>('.ui-disclosure-trigger')!;
    await click(firstDisclosure);

    const cmdInput = view.container.querySelector<HTMLInputElement>(
      'input[aria-label="Command for Playwright Live Browser (CDP)"]',
    )!;
    await typeInto(cmdInput, 'custom-playwright-mcp');

    const envInput = view.container.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="Environment variables for Playwright Live Browser (CDP)"]',
    )!;
    await typeInto(envInput, 'CDP_PORT=9222\nHEADLESS=true');

    // Who may use it is one field
    const access = view.container.querySelector('.settings-access')!;
    expect(access.querySelector('summary')?.textContent).toBe('Access: 3 personas');
    const [, , architect] = [...access.querySelectorAll('input')];
    await click(architect!);
    expect(access.querySelector('summary')?.textContent).toBe('Access: 4 personas');
    await click(access.querySelector('input')!);
    expect(access.querySelector('summary')?.textContent).toBe('Access: Every persona');

    // Add a custom MCP server
    await click(getButton('Add server', view.container));
    const addBoxInputs = [...view.container.querySelectorAll<HTMLInputElement>('.settings-add-box input')];
    await typeInto(addBoxInputs[0]!, 'Stripe MCP');
    await typeInto(addBoxInputs[1]!, 'stripe-mcp');
    const submitServerBtn = [
      ...view.container.querySelectorAll<HTMLButtonElement>('.settings-add-box button'),
    ].find((b) => b.textContent?.trim() === 'Add server')!;
    await click(submitServerBtn);

    expect(view.container.textContent).toContain('Stripe MCP');
    expect(view.container.textContent).toContain('3 of 5 on');

    // A server at an address takes headers instead of variables.
    await click(getButton('Add server', view.container));
    const box = () => view.container.querySelector<HTMLElement>('.settings-add-box')!;
    await choose(box().querySelector<HTMLButtonElement>('.ui-select')!, 'http');
    expect(box().textContent).not.toContain('Environment variables');
    await typeInto(box().querySelector('input')!, 'Far');
    await typeInto(box().querySelector<HTMLInputElement>('input[type="url"]')!, 'https://far.example/mcp');
    await typeInto(box().querySelector('textarea')!, 'Authorization: Bearer a:b');
    await click(getButton('Add server', box()));

    // Open Details on first skill and edit rule text
    const allDisclosures = [...view.container.querySelectorAll<HTMLButtonElement>('.ui-disclosure-trigger')];
    const firstSkillDisclosure = allDisclosures[6]!;
    await click(firstSkillDisclosure);

    const ruleTextarea = view.container.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="Rule text for High-Craft UI & Design Systems Skill"]',
    )!;
    await typeInto(ruleTextarea, 'UPDATED UI SKILL RULE');

    // Add a custom skill
    await click(getButton('Add skill', view.container));
    const skillBox = view.container.querySelector('.settings-add-box')!;
    const skillInputs = [...skillBox.querySelectorAll<HTMLInputElement>('input')];
    const skillTextarea = skillBox.querySelector<HTMLTextAreaElement>('textarea')!;
    await typeInto(skillInputs[0]!, 'Hexagonal Domain Rules');
    await typeInto(skillInputs[1]!, 'Enforces domain boundaries.');
    await typeInto(skillTextarea, 'Keep domain pure and free of framework imports.');
    const submitSkillBtn = [...skillBox.querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => b.textContent?.trim() === 'Add skill',
    )!;
    await click(submitSkillBtn);

    expect(view.container.textContent).toContain('Hexagonal Domain Rules');
    expect(view.container.textContent).toContain('5 of 5 on');

    // Save and verify PATCH payload
    await click(getButton('Save', view.container));
    await waitFor(() => expect(savedPatches).toHaveLength(1));

    const savedServers = savedPatches[0]!.mcpServers as McpServerEntry[];
    const savedSkills = savedPatches[0]!.skillPlugins as SkillPluginEntry[];

    expect(savedServers).toHaveLength(6);
    expect(savedServers.find((s) => s.id === 'far')).toMatchObject({
      transport: 'http',
      env: {},
      headers: { Authorization: 'Bearer a:b' },
    });
    const playwrightSrv = savedServers.find((s) => s.id === 'playwright')!;
    expect(playwrightSrv.command).toBe('custom-playwright-mcp');
    expect(playwrightSrv.env).toEqual({ CDP_PORT: '9222', HEADLESS: 'true' });

    const stripeSrv = savedServers.find((s) => s.id === 'stripe-mcp')!;
    expect(stripeSrv.name).toBe('Stripe MCP');
    expect(stripeSrv.builtIn).toBe(false);

    expect(savedSkills).toHaveLength(5);
    const uiSkill = savedSkills.find((s) => s.id === 'modern-ui-craft')!;
    expect(uiSkill.instructions).toBe('UPDATED UI SKILL RULE');

    const hexSkill = savedSkills.find((s) => s.id === 'hexagonal-domain-rules')!;
    expect(hexSkill.name).toBe('Hexagonal Domain Rules');
    expect(hexSkill.builtIn).toBe(false);

    // Remove the custom MCP server and custom skill
    const removeStripeBtn = view.container.querySelector<HTMLButtonElement>(
      'button[aria-label="Remove Stripe MCP"]',
    )!;
    await click(removeStripeBtn);
    expect(view.container.textContent).not.toContain('Stripe MCP');

    const removeHexBtn = view.container.querySelector<HTMLButtonElement>(
      'button[aria-label="Remove Hexagonal Domain Rules"]',
    )!;
    await click(removeHexBtn);
    expect(view.container.textContent).not.toContain('Hexagonal Domain Rules');
  });

  it('still has what was not saved after another page was open, until it is discarded', async () => {
    vi.mocked(api).mockImplementation(apiRoutes({ 'GET /api/factory/settings': () => makeSettings() }));
    const open = async () => {
      const { container } = await renderDom(
        createElement(SettingsPage, { theme: 'dark', onChangeTheme: () => undefined }),
        { path: '/settings?tab=mcp_plugins' },
      );
      await waitFor(() => expect(container.textContent).toContain('of 4 on'));
      return container;
    };
    const asks = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));

    await click((await open()).querySelector('button[aria-label="Enable Context7 Live Library Docs"]')!);
    await cleanup();
    expect(asks()).toBe(true);
    const again = await open();
    expect(again.textContent).toContain('2 of 4 on');
    await click(getButton('Discard', again));
    expect(again.textContent).toContain('1 of 4 on');
    expect(asks()).toBe(false);
    await cleanup();
    expect((await open()).textContent).toContain('1 of 4 on');
  });
});
