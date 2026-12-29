// @vitest-environment happy-dom
import { createElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type * as ApiModule from './api';
import { api } from './api';
import { AuthGate } from './auth';
import { cleanup, click, renderDom, waitFor } from './domRender';

vi.mock('./api', async (original) => ({ ...(await original<typeof ApiModule>()), api: vi.fn() }));
beforeEach(() => void vi.mocked(api).mockReset());
afterEach(cleanup);

const openHelp = async (state: object) => {
  vi.mocked(api).mockResolvedValue({ setupRequired: false, authenticated: false, ...state });
  const { container } = await renderDom(createElement(AuthGate, null));
  await waitFor(() => expect(container.querySelector('.auth-link')).toBeTruthy());
  await click(container.querySelector<HTMLButtonElement>('.auth-link')!);
  const commands = [...container.querySelectorAll('.auth-command code')].map((c) => c.textContent);
  return { container, commands };
};

it("names this install's container, and moves on by itself once the password is reset", async () => {
  const { container, commands } = await openHelp({ containerId: 'ad5db205a9ce' });
  expect(commands).toEqual(['docker exec ad5db205a9ce reset-password', 'reset-password']);
  vi.mocked(api).mockResolvedValue({ setupRequired: true, authenticated: false });
  await waitFor(() => expect(container.querySelector('#setup-password')).toBeTruthy(), 5_000);
});

it('names only the command for the container shell where the container is not known', async () => {
  expect((await openHelp({})).commands).toEqual(['reset-password']);
});
