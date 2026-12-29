// @vitest-environment happy-dom
import type { RunArtifact, RunBuildOutputsResponse } from '@emberline/protocol';
import { createElement } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from './api';
import type * as ApiModule from './api';
import { RunFiles } from './components/run/RunFiles';
import { apiRoutes, cleanup, click, getButton, renderDom, settle, waitFor } from './domRender';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiModule>()),
  api: vi.fn(),
}));

afterEach(cleanup);

const file = (path: string, kind: RunArtifact['kind']): RunArtifact => ({
  path,
  name: path.split('/').at(-1)!,
  kind,
  sizeBytes: 2048,
  mtime: '2026-12-22T00:00:00.000Z',
});

async function show(outputs: RunBuildOutputsResponse['outputs'], artifacts: RunArtifact[]) {
  vi.mocked(api).mockImplementation(
    apiRoutes({
      'GET /api/runs/r1/build-outputs': () => ({ worktreePath: '/w/r1', hostWorktreePath: null, outputs }),
      'GET /api/runs/r1/artifacts': () => artifacts,
    }),
  );
  return (await renderDom(createElement(RunFiles, { runId: 'r1', refreshKey: null }))).container;
}

it('shows what a run built, its pictures and its reports, each to open or download', async () => {
  const apk = {
    path: 'app/build/app.apk',
    name: 'app.apk',
    sizeBytes: 5_242_880,
    mtime: '2026-12-22T00:00:00.000Z',
    tracked: false,
    platform: null,
  };
  const container = await show(
    [apk],
    [file('shots/home page.png', 'image'), file('report/index.html', 'document'), file(apk.path, 'file')],
  );
  await waitFor(() => expect(container.querySelector('img')).not.toBeNull());
  expect(container.querySelector('a[download]')?.getAttribute('href')).toBe(
    '/api/runs/r1/build-outputs/download?path=app%2Fbuild%2Fapp.apk',
  );
  expect(container.textContent).toContain('5.0 MB, not in git');
  expect(container.querySelector('img')?.getAttribute('src')).toContain('path=shots%2Fhome%20page.png');
  // The build is listed once, as a build.
  await click(getButton('1 report or trace', container));
  expect(container.textContent).toContain('report/index.html');
});

it('takes no space for a run that made no files', async () => {
  const container = await show([], []);
  await settle();
  expect(container.textContent).toBe('');
});
