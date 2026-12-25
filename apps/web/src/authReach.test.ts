// @vitest-environment happy-dom
import { createElement } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type * as ApiModule from './api';
import { api, UnreachableError } from './api';
import { AuthGate } from './auth';
import { cleanup, renderDom, waitFor } from './domRender';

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
