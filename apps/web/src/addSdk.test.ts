// @vitest-environment happy-dom
import type { CustomSdk } from '@emberline/protocol';
import { createElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api } from './api';
import type * as ApiModule from './api';
import { SdkToolchainPanel } from './components/SdkToolchainPanel';
import { apiRoutes, cleanup, click, getButton, renderDom, waitFor } from './domRender';

vi.mock('./api', async (original) => ({ ...(await original<typeof ApiModule>()), api: vi.fn() }));

const CHIP: CustomSdk = {
  name: 'Chip Tools',
  url: 'https://example.com/chip.tar.gz',
  sha256: 'a'.repeat(64),
  programs: 'bin',
  variables: [{ name: 'CHIP_HOME', value: '{folder}/lib=1' }],
};
const calls: [string, unknown][] = [];

beforeEach(() => {
  calls.length = 0;
  const note = (what: string, answer: unknown) => (body?: unknown) => {
    calls.push([what, body]);
    return answer;
  };
  vi.mocked(api).mockImplementation(
    apiRoutes({
      'POST /api/toolchain/custom-sdks': note('add', {}),
      'DELETE /api/toolchain/custom-sdks/chip-tools': note('remove', {}),
      'DELETE /api/toolchain/suggested-sdks/chip-tools': note('dismiss', {}),
      'POST /api/toolchain/sdk/custom-chip-tools/action': note('action', { terminal: { id: 'term-1' } }),
    }),
  );
});
afterEach(async () => {
  vi.restoreAllMocks();
  await cleanup();
});

it("fills the form in with an agent's suggestion, then adds and installs it", async () => {
  const onChanged = vi.fn();
  const { container } = await renderDom(
    createElement(SdkToolchainPanel, { sdks: [], suggested: [CHIP], onChanged }),
  );
  expect(container.textContent).toContain('Suggested by an agent: Chip Tools');
  await click(getButton('Dismiss'));
  expect(calls.splice(0)).toEqual([['dismiss', undefined]]);

  await click(getButton('Check and add'));
  expect(container.querySelector('textarea')?.value).toBe('CHIP_HOME={folder}/lib=1');
  await click(getButton('Add and install'));
  await waitFor(() => expect(window.location.pathname).toBe('/terminals/term-1'));
  expect(calls).toEqual([
    ['add', CHIP],
    ['action', { action: 'install' }],
  ]);
});

it('shows what was approved and removes it after a question', async () => {
  const onChanged = vi.fn();
  const row = {
    id: 'custom-chip-tools',
    label: 'Chip Tools',
    description: '',
    sizeHint: '',
    installed: true,
    version: null,
    latest: null,
    line: null,
    installing: false,
    terminalId: null,
    custom: CHIP,
  };
  const { container } = await renderDom(createElement(SdkToolchainPanel, { sdks: [row], onChanged }));
  await click(getButton('Details'));
  expect(container.textContent).toContain(CHIP.sha256);
  const ask = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true);
  await click(getButton('Remove'));
  expect(calls).toEqual([]);
  await click(getButton('Remove'));
  expect(ask).toHaveBeenCalledTimes(2);
  await waitFor(() => expect(onChanged).toHaveBeenCalled());
  expect(calls).toEqual([['remove', undefined]]);
});
