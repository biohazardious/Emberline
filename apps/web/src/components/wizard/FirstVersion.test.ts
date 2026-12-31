// @vitest-environment happy-dom
import type { FirstVersion as FirstVersionView } from '@emberline/protocol';
import { createElement } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../../api';
import type * as ApiModule from '../../api';
import { apiRoutes, cleanup, click, getButton, renderDom, waitFor } from '../../domRender';
import { FirstVersion } from './FirstVersion';

vi.mock('../../api', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiModule>()),
  api: vi.fn(),
}));
afterEach(async () => {
  await cleanup();
  vi.mocked(api).mockReset();
});

it('shows what goes in and what does not, and saves exactly that', async () => {
  const url = '/api/workspaces/folders/my%20notes/first-version';
  const view: FirstVersionView = {
    files: ['app.js', 'config.js'],
    fileCount: 700,
    bytes: 2048,
    leftOut: ['.env'],
    withKeys: ['config.js'],
    seen: 'abc',
  };
  const sent: unknown[] = [];
  vi.mocked(api).mockImplementation(
    apiRoutes({ [`GET ${url}`]: () => view, [`POST ${url}`]: (body?: unknown) => sent.push(body) }),
  );
  const onSaved = vi.fn();
  const { container: page } = await renderDom(createElement(FirstVersion, { folder: 'my notes', onSaved }));
  await waitFor(() => expect(page.textContent).toContain('700 files go in'));
  expect(page.textContent).toContain('1 stays out');
  expect(page.textContent).toContain('looks like a key or a password');
  expect(sent).toEqual([]);
  await click(getButton('Save the first version', page));
  await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
  expect(sent).toEqual([{ seen: 'abc' }]);
});
