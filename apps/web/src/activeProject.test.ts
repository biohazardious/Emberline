// @vitest-environment happy-dom
import type { ActiveProjectPreference, Project } from '@emberline/protocol';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from './api';
import type * as ApiModule from './api';
import { apiRoutes, cleanup, click, deferred, getButton, renderDom, settle, waitFor } from './domRender';
import { useActiveProject } from './hooks/useActiveProject';
import { SERVER_CHOICE_WAIT_MS } from './projectPaths';
import { testProject } from './testRun';
import { toastInfo } from './toast';
import type * as ToastModule from './toast';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiModule>()),
  api: vi.fn(),
}));
vi.mock('./toast', async (importOriginal) => ({
  ...(await importOriginal<typeof ToastModule>()),
  toastInfo: vi.fn(),
}));

const BOTH = [testProject('a', 'Alpha'), testProject('b', 'Beta')];
let serverChoice: Promise<ActiveProjectPreference>;

function Probe({ projects, location = '/' }: { projects?: Project[]; location?: string }) {
  const { activeId, selectProject } = useActiveProject(projects, location);
  return createElement(
    'div',
    null,
    createElement('p', null, activeId === undefined ? 'waiting' : (activeId ?? 'none')),
    createElement('button', { type: 'button', onClick: () => selectProject('a') }, 'Pick Alpha'),
  );
}
const shown = () => document.querySelector('p')?.textContent;

beforeEach(() => {
  localStorage.clear();
  vi.mocked(api).mockImplementation(
    apiRoutes({
      'GET /api/projects/active': () => serverChoice,
      'PUT /api/projects/active': (body) => body,
    }),
  );
});
afterEach(async () => {
  await cleanup();
  vi.useRealTimers();
  vi.mocked(api).mockReset();
  vi.mocked(toastInfo).mockReset();
});

describe('useActiveProject', () => {
  it("waits for the server's choice, then uses it", async () => {
    const choice = deferred<ActiveProjectPreference>();
    serverChoice = choice.promise;
    await renderDom(createElement(Probe, { projects: BOTH }));
    expect(shown()).toBe('waiting');
    choice.resolve({ activeProjectId: 'b' });
    await waitFor(() => expect(shown()).toBe('b'));
  });

  it('uses the first project when the server is slow, and says so when its choice arrives later', async () => {
    vi.useFakeTimers();
    const choice = deferred<ActiveProjectPreference>();
    serverChoice = choice.promise;
    await renderDom(createElement(Probe, { projects: BOTH }));
    await settle(SERVER_CHOICE_WAIT_MS - 200);
    expect(shown()).toBe('waiting');
    await settle(400);
    expect(shown()).toBe('a');
    choice.resolve({ activeProjectId: 'b' });
    await waitFor(() => expect(shown()).toBe('b'));
    expect(localStorage.getItem('emberline.activeProjectId')).toBe('b');
    expect(vi.mocked(toastInfo).mock.calls).toEqual([
      ['Switched to Beta, the active project saved on the server.'],
    ]);
  });

  it('a late server choice does not undo a project picked since', async () => {
    vi.useFakeTimers();
    const choice = deferred<ActiveProjectPreference>();
    serverChoice = choice.promise;
    await renderDom(createElement(Probe, { projects: BOTH }));
    await settle(SERVER_CHOICE_WAIT_MS + 200);
    await click(getButton('Pick Alpha'));
    choice.resolve({ activeProjectId: 'b' });
    await settle(100);
    expect(shown()).toBe('a');
    expect(toastInfo).not.toHaveBeenCalled();
  });

  it('moves on when the active project is deleted', async () => {
    serverChoice = Promise.resolve({ activeProjectId: 'b' });
    localStorage.setItem('emberline.activeProjectId', 'a');
    const view = await renderDom(createElement(Probe, { projects: BOTH }));
    expect(shown()).toBe('a');
    await view.rerender(createElement(Probe, { projects: [BOTH[1]!] }));
    await waitFor(() => expect(shown()).toBe('b'));
  });

  it('follows the project in the address, and remembers it', async () => {
    localStorage.setItem('emberline.activeProjectId', 'a');
    await renderDom(createElement(Probe, { projects: BOTH, location: '/projects/b/git' }));
    expect(shown()).toBe('b');
    expect(localStorage.getItem('emberline.activeProjectId')).toBe('b');
  });

  it('is none without projects', async () => {
    await renderDom(createElement(Probe, { projects: [] }));
    expect(shown()).toBe('none');
  });
});
