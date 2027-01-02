// @vitest-environment happy-dom
import { API_VERSION, type Notice, type SchedulerState, type SystemStatus } from '@emberline/protocol';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, UnreachableError } from './api';
import type * as ApiModule from './api';
import { FinishButton } from './components/Finishing';
import { openNotices, SystemLine, systemMessages } from './components/SystemLine';
import { apiRoutes, cleanup, click, getButton, renderDom, waitFor } from './domRender';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiModule>()),
  api: vi.fn(),
}));

const healthy = {
  version: '1.0.0',
  apiVersion: API_VERSION,
  ptyd: 'connected',
  runnerOutdated: false,
  runnerUpdateAvailable: false,
  runnerNotSecured: false,
  runnerCannotConfine: false,
  runnerUnseparated: false,
  runnerProblem: null,
  opsMissing: false,
  sshKeyMissing: [],
  docker: { enabled: true, checked: true, available: true, version: '27.0' },
} as unknown as SystemStatus;
const quiet = { shown: false, dismiss: () => undefined };
const ids = (patch: Partial<SystemStatus>) =>
  systemMessages({ ...healthy, ...patch }, quiet).map((m) => m.id);

const notice: Notice = {
  id: 'n1',
  kind: 'new_models',
  title: 'Antigravity has 2 new models',
  text: 'Gemini 4 Hydrogen',
  link: '/settings?tab=providers',
  createdAt: '2026-12-01T00:00:00.000Z',
  dismissedAt: null,
  key: 'k1',
};
let notices: Notice[];

beforeEach(() => {
  localStorage.clear();
  notices = [notice];
  vi.mocked(api).mockImplementation(
    apiRoutes({
      'GET /api/notices': () => notices,
      'POST /api/notices/n1/dismiss': () => {
        notices = [{ ...notice, dismissedAt: '2026-12-02T00:00:00.000Z' }];
        return { ok: true };
      },
    }),
  );
});
afterEach(cleanup);

describe('systemMessages', () => {
  it('says nothing about a healthy system, before the first status, or about a Docker that is off', () => {
    expect(ids({})).toEqual([]);
    expect(systemMessages(undefined, quiet)).toEqual([]);
    expect(ids({ docker: { enabled: false, checked: true, available: false } as never })).toEqual([]);
  });

  it('puts what stops agents before what only limits them', () => {
    expect(
      ids({
        runnerUpdateAvailable: true,
        ptyd: 'disconnected' as never,
        opsMissing: true,
        apiVersion: API_VERSION + 1,
        docker: { enabled: true, checked: true, available: false } as never,
      }),
    ).toEqual(['ops', 'runner', 'reload', 'docker', 'runner-update']);
  });

  it('says that the disk is full first, and that it is almost full after what stops agents', () => {
    const down = { ptyd: 'disconnected' as never };
    expect(ids({ ...down, disk: { full: true, freeBytes: 0, startsAtBytes: 5e8 } })).toEqual([
      'disk',
      'runner',
    ]);
    expect(ids({ ...down, disk: { full: false, freeBytes: 3e8, startsAtBytes: null } })).toEqual([
      'runner',
      'disk',
    ]);
    expect(ids({ disk: null })).toEqual([]);
  });

  it('says that agents are not kept inside their project where the kernel cannot do it', () => {
    expect(ids({ runnerCannotConfine: true })).toEqual(['runner-cannot-confine']);
    expect(ids({ runnerCannotConfine: true, runnerUnseparated: true })).toEqual(['runner-unseparated']);
  });
});

describe('SystemLine', () => {
  it('offers a reload when the language was changed on another device', async () => {
    const { container } = await renderDom(
      createElement(SystemLine, { system: healthy, newLanguage: 'tr' as const }),
    );
    await waitFor(() => expect(container.textContent).toContain('The language was changed to Türkçe.'));
    expect(getButton('Reload', container)).toBeTruthy();
    const plainHttp = { shown: true, dismiss: () => undefined };
    expect(systemMessages(healthy, plainHttp, 'tr').map((m) => m.id)).toEqual(['language', 'http']);
  });

  it('says that new tasks wait for the disk, until how much is free, and what can be cleaned up', async () => {
    const disk = { full: false, freeBytes: 200 * 2 ** 20, startsAtBytes: 512 * 2 ** 20 };
    const { container } = await renderDom(createElement(SystemLine, { system: { ...healthy, disk } }));
    await waitFor(() =>
      expect(container.textContent).toMatch(/200\S* \S+ left\. New tasks wait .* once 512\S* \S+ is free/),
    );
  });

  it('shows the most urgent message and keeps the others behind a button', async () => {
    const { container } = await renderDom(
      createElement(SystemLine, { system: { ...healthy, ptyd: 'disconnected' as never } }),
    );
    await waitFor(() => expect(getButton('1 more message', container)).toBeTruthy());
    expect(container.textContent).toContain('The runner is not connected');
    expect(container.textContent).not.toContain('Antigravity');
    await click(getButton('1 more message', container));
    expect(container.textContent).toContain('Antigravity has 2 new models');
  });

  it('lets the agents finish, says so first on every page, and starts tasks again', async () => {
    let finishing: SchedulerState['finishing'] = null;
    const state = () => ({ windows: [], finishing }) as unknown as SchedulerState;
    vi.mocked(api).mockImplementation(
      apiRoutes({
        'GET /api/notices': () => [],
        'GET /api/scheduler': state,
        'PATCH /api/scheduler': (body) => {
          const on = (body as { finishing: boolean }).finishing;
          finishing = on ? { since: '2026-12-25T00:00:00.000Z', quietAt: null, working: 2, asking: 1 } : null;
          return state();
        },
      }),
    );
    const { container } = await renderDom(
      createElement(
        'div',
        null,
        createElement(SystemLine, { system: { ...healthy, ptyd: 'disconnected' as never } }),
        createElement(FinishButton),
      ),
    );
    await waitFor(() => expect(getButton('Finish this, then stop', container)).toBeTruthy());
    await click(getButton('Finish this, then stop', container));
    await waitFor(() => expect(container.textContent).toContain('2 tasks still run'));
    expect(container.textContent).toContain('One agent waits for your answer');
    expect(container.textContent).not.toContain('Finish this, then stop');
    expect(container.textContent).not.toContain('The runner is not connected');
    await click(getButton('Start tasks again', container));
    await waitFor(() => expect(getButton('Finish this, then stop', container)).toBeTruthy());
    expect(container.textContent).not.toContain('still run');
  });

  it('says that Emberline cannot be reached until it answers again, and how to free a full disk', async () => {
    notices = [];
    const line = (props: object) => createElement(SystemLine, { system: healthy, ...props });
    const { container, rerender } = await renderDom(line({ error: new UnreachableError() }));
    expect(container.textContent).toContain('Emberline cannot be reached right now');
    await rerender(line({ error: undefined }));
    expect(container.querySelector('.system-line')).toBeNull();
    await rerender(line({ system: { ...healthy, disk: { full: true, freeBytes: 0, startsAtBytes: 5e8 } } }));
    expect(container.textContent).toContain('The disk of the server is full.');
    expect([...container.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual([
      '/?clean=runs',
      '/settings?tab=uploads',
      '/settings?tab=docker',
    ]);
  });

  it('dismisses a notice for good, and then takes no room', async () => {
    const { container } = await renderDom(createElement(SystemLine, { system: healthy }));
    await waitFor(() => expect(container.textContent).toContain('Antigravity has 2 new models'));
    expect(container.querySelector('a[href="/settings?tab=providers"]')).not.toBeNull();
    await click(getButton('Dismiss', container));
    await waitFor(() => expect(container.querySelector('.system-line')).toBeNull());
    expect(openNotices(notices)).toEqual([]);
  });
});
