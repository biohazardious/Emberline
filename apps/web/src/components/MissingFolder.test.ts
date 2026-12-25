// @vitest-environment happy-dom
import type { ImportStatusResponse, Project } from '@emberline/protocol';
import { createElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api, ApiRequestError } from '../api';
import type * as ApiModule from '../api';
import { apiRoutes, cleanup, click, getButton, renderDom, waitFor } from '../domRender';
import { MissingFolder, MissingFolderNote } from './MissingFolder';

vi.mock('../api', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiModule>()),
  api: vi.fn(),
}));

const project = {
  id: 'p1',
  name: 'Shop',
  path: '/workspaces/shop',
  importSource: 'new',
  repoUrl: 'https://github.com/alice/shop.git',
  folder: 'missing',
} as Project;
const st = (status: ImportStatusResponse['status'], more = {}): ImportStatusResponse => ({
  status,
  exitCode: null,
  terminalId: null,
  tail: '',
  ...more,
});

let status: ImportStatusResponse;
let clone: () => unknown;
beforeEach(() => {
  status = st('ready');
  clone = () => ({ terminalId: 't1' });
  vi.mocked(api).mockImplementation(
    apiRoutes({
      'GET /api/projects/p1/import-status': () => status,
      'GET /api/projects/p1/detect': () => ({ detected: { appType: 'web' } }),
      'POST /api/projects/p1/import-clone': () => clone(),
    }),
  );
});
afterEach(async () => {
  await cleanup();
  vi.mocked(api).mockReset();
});
const text = () => document.body.textContent ?? '';

it('says what comes back and what does not, and clones at one press', async () => {
  await renderDom(createElement(MissingFolder, { project }));
  expect(text()).toContain('https://github.com/alice/shop.git');
  expect(text()).toContain('What was pushed comes back.');
  expect(text()).toContain('Work that was never pushed does not come back');
  await click(getButton('Clone it again'));
  await waitFor(() => expect(text()).toContain('The repository is cloned.'));
});

it('shows why a clone failed and offers another try, but never to remove the project', async () => {
  status = st('failed', { exitCode: 128, reason: 'The server did not answer.' });
  await renderDom(createElement(MissingFolder, { project: { ...project, folder: 'cloning' as const } }));
  await waitFor(() => expect(text()).toContain('The server did not answer.'));
  expect(text()).not.toContain('Cancel');
  clone = () => {
    throw new ApiRequestError(409, 'directory_exists', 'directory already exists');
  };
  await click(getButton('Try again'));
  await waitFor(() => expect(text()).toContain('Emberline never clones over them'));
});

it('says what else a person can do without a Git address', async () => {
  await renderDom(createElement(MissingFolder, { project: { ...project, repoUrl: null } }));
  expect(text()).toContain('/workspaces/shop');
  expect(document.querySelector('button')).toBeNull();
});

it('is silent while the folder is there, and leads to the settings when it is not', async () => {
  const { container, rerender } = await renderDom(
    createElement(MissingFolderNote, { project: { ...project, folder: undefined } }),
  );
  expect(container.textContent).toBe('');
  await rerender(createElement(MissingFolderNote, { project }));
  expect(container.textContent).toContain('no task can start in it');
  expect(container.querySelector('a')?.getAttribute('href')).toBe('/projects/p1/settings');
  status = st('failed');
  await rerender(createElement(MissingFolderNote, { project: { ...project, folder: 'cloning' as const } }));
  await waitFor(() => expect(container.textContent).toContain('could not be cloned again'));
});
