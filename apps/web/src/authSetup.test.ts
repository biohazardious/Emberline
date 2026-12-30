// @vitest-environment happy-dom
import { createElement } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type * as ApiModule from './api';
import { api } from './api';
import { AuthGate } from './auth';
import { cleanup, click, getButton, renderDom, waitFor } from './domRender';

vi.mock('./api', async (original) => ({ ...(await original<typeof ApiModule>()), api: vi.fn() }));
vi.mock('./sessionKey', async (original) => ({
  ...(await original<object>()),
  currentAuthState: (read: () => Promise<unknown>) => read(),
}));
afterEach(cleanup);

it('says why the first password cannot be chosen here instead of asking for one', async () => {
  const state = { setupRequired: true, authenticated: false, sessionKeyValid: false };
  vi.mocked(api).mockResolvedValue({ ...state, setupRefused: 'only from your own network' });
  const refused = await renderDom(createElement(AuthGate, null, 'the app'));
  await waitFor(() => expect(refused.container.textContent).toContain('Only from your own network.'));
  expect(refused.container.querySelector('input')).toBeNull();
  await cleanup();
  vi.mocked(api).mockResolvedValue(state);
  const allowed = await renderDom(createElement(AuthGate, null, 'the app'));
  await waitFor(() => expect(allowed.container.querySelector('#setup-password')).toBeTruthy());
});

it('says so when the browser did not copy the new password', async () => {
  vi.mocked(api).mockResolvedValue({ setupRequired: true, authenticated: false, sessionKeyValid: false });
  vi.stubGlobal('navigator', { ...navigator, clipboard: undefined });
  Object.assign(document, { execCommand: () => false });
  const { container } = await renderDom(createElement(AuthGate, null, 'the app'));
  await waitFor(() => expect(container.querySelector('#setup-password')).toBeTruthy());
  await click(getButton('Generate password'));
  await click(container.querySelector('[aria-label="Copy password"]')!);
  await waitFor(() => expect(container.textContent).toContain('The browser did not allow the copy.'));
  vi.unstubAllGlobals();
});
