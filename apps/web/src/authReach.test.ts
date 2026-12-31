// @vitest-environment happy-dom
import { createElement } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type * as ApiModule from './api';
import { api, UnreachableError } from './api';
import { AuthGate } from './auth';
import { cleanup, getButton, renderDom, typeInto, waitFor } from './domRender';

vi.mock('./api', async (original) => ({ ...(await original<typeof ApiModule>()), api: vi.fn() }));
vi.mock('./sessionKey', async (original) => ({
  ...(await original<object>()),
  currentAuthState: (read: () => Promise<unknown>) => read(),
  getSessionKey: () => 'key',
}));
afterEach(cleanup);

it('keeps the open page, with what was typed, while Emberline cannot be reached', async () => {
  vi.mocked(api).mockResolvedValue({ setupRequired: false, authenticated: true, sessionKeyValid: true });
  const { container } = await renderDom(
    createElement(AuthGate, null, createElement('input', { id: 'typed', defaultValue: 'half a task' })),
  );
  await waitFor(() => expect(container.querySelector('#typed')).toBeTruthy());
  const field = container.querySelector('#typed');
  vi.mocked(api).mockClear();
  vi.mocked(api).mockRejectedValue(new UnreachableError());
  window.dispatchEvent(new Event('emberline:unauthorized'));
  await waitFor(() => expect(api).toHaveBeenCalled());
  expect(container.querySelector('#typed')).toBe(field);
});

it('says why the app does not open yet after the password was accepted', async () => {
  const state = { setupRequired: false, authenticated: false, sessionKeyValid: false };
  let away = false;
  vi.mocked(api).mockImplementation((async (url: string) => {
    if (url === '/api/auth/login') {
      away = true;
      return { sessionKey: 'key' };
    }
    if (away) throw new UnreachableError();
    return state;
  }) as typeof api);
  const { container } = await renderDom(createElement(AuthGate, null, 'the app'));
  await waitFor(() => expect(container.querySelector('input[type="password"]')).toBeTruthy());
  await typeInto(container.querySelector('input[type="password"]')!, 'a password');
  container.querySelector('form')!.requestSubmit();
  await waitFor(() => expect(container.querySelector('form [role="alert"]')).toBeTruthy());
  expect(getButton('Sign in').disabled).toBe(false);
});
