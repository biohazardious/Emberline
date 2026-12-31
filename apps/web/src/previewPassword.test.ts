// @vitest-environment happy-dom
import type { PreviewPasswordStatus, SetPreviewPasswordBody } from '@emberline/protocol';
import { createElement } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from './api';
import type * as ApiModule from './api';
import { PreviewPassword } from './components/PreviewPassword';
import { apiRoutes, cleanup, click, getButton, renderDom, typeInto, waitFor } from './domRender';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiModule>()),
  api: vi.fn(),
}));
afterEach(async () => {
  await cleanup();
  vi.mocked(api).mockReset();
});

it('is off at first, and is set, changed and turned off', async () => {
  let status: PreviewPasswordStatus = { on: false, guarded: false, openPorts: [] };
  const sent: unknown[] = [];
  vi.mocked(api).mockImplementation(
    apiRoutes({
      'GET /api/preview-password': () => status,
      'PUT /api/preview-password': (body) => {
        sent.push(body);
        const on = (body as SetPreviewPasswordBody).password !== null;
        status = { on, guarded: on, openPorts: on ? [4303] : [] };
        return status;
      },
    }),
  );
  const { container } = await renderDom(createElement(PreviewPassword));
  await waitFor(() => expect(container.textContent).toContain('Off:'));
  await click(getButton('Turn on', container));
  expect(container.textContent).toContain('Previews that run now are stopped.');
  const field = () => container.querySelector<HTMLInputElement>('#preview-password')!;
  await typeInto(field(), 'short');
  expect(getButton('Turn on', container).disabled).toBe(true);
  await typeInto(field(), 'only for friends');
  await click(getButton('Turn on', container));
  await waitFor(() => expect(container.textContent).toContain('they have no password: 4303'));
  expect(field()).toBeNull();

  await click(getButton('Change', container));
  expect(container.textContent).not.toContain('Previews that run now are stopped.');
  await click(getButton('Cancel', container));
  await click(getButton('Turn off', container));
  await click(getButton('Turn off', container));
  await waitFor(() => expect(container.textContent).toContain('Off:'));
  expect(sent).toEqual([{ password: 'only for friends' }, { password: null }]);
});
