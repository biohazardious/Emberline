// @vitest-environment happy-dom
import { FactorySettings, type Route } from '@emberline/protocol';
import { createElement } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from './api';
import type * as ApiModule from './api';
import { ProjectAgentsSection } from './components/projectSettings/ProjectAgentsSection';
import { projectsText } from './components/settings/automation/AccessField';
import { isMcpDraftDirty, mcpDraftFrom } from './components/settings/settingsDraft';
import { apiRoutes, choose, cleanup, click, getButton, renderDom, waitFor } from './domRender';
import { testProject } from './testRun';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiModule>()),
  api: vi.fn(),
}));
afterEach(async () => {
  await cleanup();
  vi.mocked(api).mockReset();
});

it('gives a persona other agents in one project, and goes back to the general ones', async () => {
  const sent: unknown[] = [];
  const general: Route[] = [{ agent: 'claude', model: 'opus', credential: 'login' }];
  vi.mocked(api).mockImplementation(
    apiRoutes({
      'GET /api/projects/p1/persona-routes': () => ({ routes: {} }),
      'PUT /api/projects/p1/persona-routes': (body) => {
        sent.push(body);
        return body;
      },
      'GET /api/factory/settings': () =>
        FactorySettings.parse({ enabledProviders: ['claude'], personaRoutes: { coder: general } }),
      'GET /api/toolchain/status': () => ({
        toolsDir: '',
        osInfo: '',
        nodeVersion: '',
        tools: [],
        sdks: [],
      }),
    }),
  );
  const { container } = await renderDom(
    createElement(ProjectAgentsSection, { project: testProject('p1', 'Alpha') }),
  );
  await waitFor(() => expect(container.textContent).toContain('Agents of this project'));
  await click(getButton('Agents of this project', container));
  const select = () => container.querySelector<HTMLButtonElement>('#project-agents-coder')!;
  await choose(select(), 'own');
  await click(getButton('Save', container));
  await waitFor(() => expect(sent).toEqual([{ routes: { coder: general } }]));
  await waitFor(() => expect(container.textContent).toContain('1 of its own'));
  await choose(select(), 'general');
  await click(getButton('Save', container));
  await waitFor(() => expect(sent.at(-1)).toEqual({ routes: {} }));
});

it('says for which projects a tool is', () => {
  const projects = ['a', 'b', 'c'].map((id) => ({ id, name: id.toUpperCase() }));
  expect(projectsText([], projects)).toBe('Every project');
  expect(projectsText(['a', 'c'], projects)).toBe('A, C');
  expect(projectsText(['a', 'b', 'c'], projects)).toBe('3 projects');
  expect(projectsText(['gone'], projects)).toBe('No project');
});

it('notices that a server is given to other projects', () => {
  const settings = FactorySettings.parse({ personaRoutes: {} });
  const draft = mcpDraftFrom(settings);
  expect(isMcpDraftDirty(draft, settings)).toBe(false);
  const [first, ...others] = draft.mcpServers;
  const next = { ...draft, mcpServers: [{ ...first!, projects: ['p1'] }, ...others] };
  expect(isMcpDraftDirty(next, settings)).toBe(true);
});
