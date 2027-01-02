// @vitest-environment happy-dom
import type { Deployment, DeployView } from '@emberline/protocol';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from './api';
import type * as ApiModule from './api';
import { DeployTab } from './components/deploy/DeployTab';
import { apiRoutes, cleanup, click, getButton, renderDom, waitFor } from './domRender';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiModule>()),
  api: vi.fn(),
}));

const deployment = (patch: Partial<Deployment>): Deployment => ({
  id: 1,
  projectId: 'p',
  serverName: 'Home',
  place: 'Home',
  commit: 'a'.repeat(40),
  subject: 'Add a theme',
  state: 'live',
  phase: null,
  left: null,
  error: null,
  missing: [],
  hasLog: false,
  createdAt: '2026-12-24T10:00:00.000Z',
  finishedAt: '2026-12-24T10:01:00.000Z',
  ...patch,
});
const view = (deployments: Deployment[]): DeployView => ({
  servers: [{ id: 's', name: 'Home' }],
  places: [
    {
      id: 'x',
      name: 'Home',
      serverId: 's',
      folder: '/srv/app',
      command: '',
      checkUrl: null,
      auto: false,
      waits: null,
      live: null,
      deployments,
    },
  ],
  suggestedCommand: '',
  branch: 'main',
  next: null,
  elsewhere: [],
});

describe('the deploy page', () => {
  afterEach(async () => {
    await cleanup();
    vi.useRealTimers();
  });

  it('lists what changes at the place before the person says yes', async () => {
    const now = view([]);
    now.places[0] = { ...now.places[0]!, live: deployment({}), auto: true, waits: 'checks_failed' };
    now.next = { commit: 'b'.repeat(40), subject: 'Merge AB-2', missing: [] };
    vi.mocked(api).mockImplementation(
      apiRoutes({
        'GET /api/projects/p/deploy': () => now,
        [`GET /api/projects/p/deploy/changes?from=${'a'.repeat(40)}&to=${'b'.repeat(40)}`]: () => ({
          added: [{ commit: 'b'.repeat(40), key: 'AB-2', title: 'Add a basket' }],
          removed: [{ commit: 'c'.repeat(40), key: null, title: 'Fix by hand' }],
          more: false,
        }),
      }),
    );
    const { container } = await renderDom(createElement(DeployTab, { projectId: 'p' }));
    await waitFor(() => expect(container.textContent).toContain('its build or tests did not pass'));
    await click(getButton('Deploy the newest version', container));
    await waitFor(() => expect(document.body.textContent).toContain('1 change goes thereAB-2 Add a basket'));
    expect(document.body.textContent).toContain('1 change is taken away therecccccccc Fix by hand');
  });

  it('tells a screen reader how a deploy ends, in a region that was there before', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const old = deployment({ id: 1, state: 'failed', error: 'Old trouble.' });
    let now = view([old]);
    vi.mocked(api).mockImplementation(apiRoutes({ 'GET /api/projects/p/deploy': () => now }));
    const { container } = await renderDom(createElement(DeployTab, { projectId: 'p' }));
    await waitFor(() => expect(container.querySelector('.sr-only[role="status"]')).not.toBeNull());
    const region = container.querySelector('.sr-only[role="status"]')!;
    // One that ended before this visit is no news.
    expect(region.textContent).toBe('');

    now = view([deployment({ id: 2, state: 'running', phase: 'command' }), old]);
    await vi.advanceTimersByTimeAsync(61_000);
    await waitFor(() => expect(region.textContent).toBe('Running the command…'));
    now = view([deployment({ id: 2 }), old]);
    await vi.advanceTimersByTimeAsync(6_000);
    await waitFor(() => expect(region.textContent).toBe('Deployed to Home.'));
    expect(container.contains(region)).toBe(true);
  });
});
