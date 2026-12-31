// @vitest-environment happy-dom
import type { Project, ProjectSdkVersionsResponse, SdkStatus, UpdatesResponse } from '@emberline/protocol';
import { createElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api } from './api';
import type * as ApiModule from './api';
import { ProjectSdkVersionsSection } from './components/projectSettings/ProjectSdkVersionsSection';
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
  config: { autoCheck: true, tokenConfigured: false, ownSource: false },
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
    ],
  },
};
let versions: ProjectSdkVersionsResponse = {
  sdks: [{ sdk: 'java', major: null, usual: 21, installed: [17, 21] }],
};
const version = (major: number, more: Partial<SdkStatus> = {}): SdkStatus => ({
  id: major === 21 ? 'java' : `java-${major}`,
  label: `Java ${major}`,
  description: '',
  sizeHint: '',
  installed: false,
  version: null,
  latest: null,
  line: { sdk: 'java', major, ended: major === 19 },
  installing: false,
  terminalId: null,
  custom: null,
  ...more,
});
/** Chooses in the page's own select, which lists its options only while it is open. */
const choose = async (field: Element, value: string) => {
  await click(field as HTMLElement);
  await click(document.querySelector<HTMLElement>(`[role=option][data-value="${value}"]`)!);
};

beforeEach(() => {
  calls.length = 0;
  vi.mocked(api).mockImplementation(
    apiRoutes({
      'GET /api/updates': () => updates,
      'POST /api/toolchain/sdk/dotnet/action': note('dotnet', terminal),
      'POST /api/toolchain/sdk/java/action': note('java', terminal),
      'POST /api/toolchain/sdk/java-17/action': note('java-17', terminal),
      'POST /api/toolchain/sdk/java-19/action': note('java-19', terminal),
      'GET /api/projects/shop/sdk-versions': () => versions,
      'PATCH /api/projects/shop/sdk-versions': (body?: unknown) => {
        calls.push(['choose', body]);
        const { major } = body as { major: number | null };
        versions = { sdks: versions.sdks.map((sdk) => ({ ...sdk, major })) };
        return versions;
      },
    }),
  );
});
afterEach(async () => {
  vi.restoreAllMocks();
  await cleanup();
});

it('updates an SDK from Updates', async () => {
  const { container } = await renderDom(createElement(UpdatesPanel));
  await waitFor(() => expect(container.textContent).toContain('10.0.405 → 10.0.406'));
  await click(getButton('Update', container));
  await waitFor(() => expect(calls).toEqual([['dotnet', { action: 'update' }]]));
});

it('has one row for a language, with its versions and one more to add', async () => {
  const sdks = [
    version(21, { installed: true, version: 'JDK 21.0.13+9', latest: 'JDK 21.0.14+7' }),
    version(17),
    version(19),
    version(25, { installed: true, version: 'JDK 25+36' }),
  ];
  const { container } = await renderDom(createElement(SdkToolchainPanel, { sdks, onChanged: vi.fn() }));
  expect(container.querySelectorAll('[data-sdk-row]')).toHaveLength(1);
  expect([...container.querySelectorAll('[data-sdk-version]')].map((x) => x.textContent)).toEqual([
    expect.stringContaining('Java 25JDK 25+36'),
    expect.stringContaining('JDK 21.0.13+9 → JDK 21.0.14+7'),
  ]);
  await click(getButton('Update', container));
  await waitFor(() => expect(calls).toEqual([['java', { action: 'update' }]]));

  // One that still gets updates is suggested.
  const field = container.querySelector('[role=combobox]')!;
  expect(field.textContent).toBe('Java 17');
  await choose(field, 'java-19');
  expect(field.textContent).toBe('Java 19');
  await click(getButton('Add version', container));
  await waitFor(() => expect(calls[1]).toEqual(['java-19', { action: 'install' }]));
});

it('starts with the version that comes with Emberline', async () => {
  const sdks = [version(21), version(17), version(25)];
  const { container } = await renderDom(createElement(SdkToolchainPanel, { sdks, onChanged: vi.fn() }));
  expect(container.querySelector('[role=combobox]')!.textContent).toBe('Java 21');
  await click(getButton('Install', container));
  await waitFor(() => expect(calls).toEqual([['java', { action: 'install' }]]));
});

it('lets a person choose the version for a project only when there is more than one', async () => {
  const project = { id: 'shop' } as Project;
  const { container } = await renderDom(createElement(ProjectSdkVersionsSection, { project }));
  await waitFor(() => expect(container.querySelector('[role=combobox]')).not.toBeNull());
  const field = container.querySelector('[role=combobox]')!;
  await choose(field, '17');
  await waitFor(() => expect(calls).toEqual([['choose', { sdk: 'java', major: 17 }]]));
  await waitFor(() => expect(field.textContent).toBe('Java 17'));
  await choose(field, 'auto');
  await waitFor(() => expect(calls[1]).toEqual(['choose', { sdk: 'java', major: null }]));
  await cleanup();
  versions = { sdks: [] };
  const before = vi.mocked(api).mock.calls.length;
  const none = await renderDom(createElement(ProjectSdkVersionsSection, { project }));
  await waitFor(() => expect(vi.mocked(api).mock.calls.length).toBeGreaterThan(before));
  expect(none.container.textContent).toBe('');
});
