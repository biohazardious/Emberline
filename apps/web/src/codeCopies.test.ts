// @vitest-environment happy-dom
import type { CodeCopies as CodeCopiesView, CodeCopy } from '@emberline/protocol';
import { createElement } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from './api';
import type * as ApiModule from './api';
import { CodeCopies } from './components/settings/backups/CodeCopies';
import { apiRoutes, cleanup, click, getButton, renderDom, typeInto, waitFor } from './domRender';

vi.mock('./api', async (original) => ({ ...(await original<typeof ApiModule>()), api: vi.fn() }));
afterEach(async () => {
  await cleanup();
  vi.mocked(api).mockReset();
});

const copy = (project: string, state: CodeCopy['state']): CodeCopy => ({
  name: `emberline-code-${project}-00000000.bundle`,
  project,
  state,
  sizeBytes: 2048,
  at: '2026-12-31T10:00:00.000Z',
});

it('offers a copy only where the code is gone, asks for a name for a new project, and leads to it', async () => {
  let view: CodeCopiesView = {
    copies: [copy('here', 'here'), copy('lost', 'missing'), copy('old', 'deleted')],
    working: null,
    last: null,
  };
  const sent: unknown[] = [];
  vi.mocked(api).mockImplementation(
    apiRoutes({
      'GET /api/backups/code': () => view,
      'POST /api/backups/code/bring-back': (body) => {
        sent.push(body);
        return (view = { ...view, last: { projectId: 'p9', project: 'New', error: null } });
      },
    }),
  );
  const { container: page } = await renderDom(createElement(CodeCopies));
  expect(api).not.toHaveBeenCalled();
  await click(getButton('Show the copies', page));
  const back = (project: string) =>
    page.querySelector<HTMLButtonElement>(`[aria-label="Bring back ${project}"]`);
  await waitFor(() => expect(back('lost')).toBeTruthy());
  expect(back('here')).toBeNull();
  await click(back('lost')!);
  await waitFor(() => expect(sent).toEqual([{ name: copy('lost', 'missing').name }]));
  await click(back('old')!);
  expect(sent).toHaveLength(1);
  await typeInto(page.querySelector<HTMLInputElement>('input')!, 'New');
  await click(getButton('Make it a project', page));
  await waitFor(() => expect(sent.at(-1)).toEqual({ name: copy('old', 'deleted').name, projectName: 'New' }));
  await waitFor(() => expect(page.querySelector('a')?.getAttribute('href')).toBe('/projects/p9'));
});
