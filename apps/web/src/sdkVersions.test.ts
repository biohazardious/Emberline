// @vitest-environment happy-dom
import type { Project, SdkStatus, UpdatesResponse } from '@emberline/protocol';
import { createElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api } from './api';
import type * as ApiModule from './api';
import { ProjectDotnetSection } from './components/projectSettings/ProjectDotnetSection';
import { SdkToolchainPanel } from './components/SdkToolchainPanel';
import { UpdatesPanel } from './components/UpdatesPanel';
import { apiRoutes, cleanup, click, getButton, renderDom, waitFor } from './domRender';

vi.mock('./api', async (original) => ({ ...(await original<typeof ApiModule>()), api: vi.fn() }));

const calls: [string, unknown][] = [];
const note = (what: string, answer: unknown) => (body?: unknown) => {
  calls.push([what, body]);
  return answer;
};
const terminal = { terminal: { id: 'term-1' } };
const item = { kind: 'sdk' as const, note: null, provider: null, mcpId: null };
const updates: UpdatesResponse = {
  config: { autoCheck: true, tokenConfigured: false },
  status: {
    checkedAt: null,
    currentVersion: '1.0.0',
    release: null,
    available: 1,
    items: [
      {
        ...item,
        id: 'sdk:dotnet',
        name: '.NET 10 SDK',
        installed: '10.0.405',
        latest: '10.0.406',
        state: 'update_available',
      },
      {
        ...item,
        id: 'sdk:dotnet-11',
        name: '.NET 11 SDK',
        installed: null,
        latest: '11.0.101',
        state: 'not_installed',
      },
    ],
  },
};
let dotnet = {
  major: null as number | null,
  installed: [
    { major: 10, version: '10.0.405' },
    { major: 11, version: '11.0.101' },
  ],
};

beforeEach(() => {
  calls.length = 0;
  vi.mocked(api).mockImplementation(
    apiRoutes({
      'GET /api/updates': () => updates,
      'POST /api/toolchain/sdk/dotnet/action': note('dotnet', terminal),
      'POST /api/toolchain/sdk/dotnet-11/action': note('dotnet-11', terminal),
      'GET /api/projects/shop/dotnet': () => dotnet,
      'PATCH /api/projects/shop/dotnet': (body?: unknown) => {
        calls.push(['choose', body]);
        dotnet = { ...dotnet, ...(body as { major: number | null }) };
        return dotnet;
      },
    }),
  );
});
afterEach(async () => {
  vi.restoreAllMocks();
  await cleanup();
});

it('updates an SDK from Updates, and installs a newer .NET beside it', async () => {
  const { container } = await renderDom(createElement(UpdatesPanel));
  await waitFor(() => expect(container.textContent).toContain('10.0.405 → 10.0.406'));
  expect(container.textContent).toContain('.NET 11 SDK');
  await click(getButton('Update', container));
  await waitFor(() => expect(calls).toEqual([['dotnet', { action: 'update' }]]));
  await click(getButton('Install', container));
  await waitFor(() => expect(calls[1]).toEqual(['dotnet-11', { action: 'install' }]));
});

it('says Update instead of Reinstall when there is a newer release', async () => {
  const sdk: SdkStatus = {
    id: 'dotnet',
    label: '.NET 10 SDK',
    description: '',
    sizeHint: '',
    installed: true,
    version: '10.0.405',
    latest: '10.0.406',
    installing: false,
    terminalId: null,
    custom: null,
  };
  const { container } = await renderDom(
    createElement(SdkToolchainPanel, { sdks: [sdk], onChanged: vi.fn() }),
  );
  expect(container.textContent).toContain('10.0.405 → 10.0.406');
  await click(getButton('Update', container));
  await waitFor(() => expect(calls).toEqual([['dotnet', { action: 'update' }]]));
});

it('lets a person choose the .NET of a project only when there is more than one', async () => {
  const project = { id: 'shop' } as Project;
  const { container } = await renderDom(createElement(ProjectDotnetSection, { project }));
  await waitFor(() => expect(container.querySelectorAll('input[type=radio]')).toHaveLength(3));
  await click(container.querySelector<HTMLInputElement>('input[value="11"]')!);
  await waitFor(() => expect(calls).toEqual([['choose', { major: 11 }]]));
  await click(container.querySelector<HTMLInputElement>('input[value="auto"]')!);
  await waitFor(() => expect(calls[1]).toEqual(['choose', { major: null }]));
  await cleanup();
  dotnet = { major: null, installed: dotnet.installed.slice(0, 1) };
  const one = await renderDom(createElement(ProjectDotnetSection, { project }));
  await waitFor(() => expect(vi.mocked(api).mock.calls.length).toBeGreaterThan(3));
  expect(one.container.textContent).toBe('');
});
