// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import type { NotificationSettingsView, PushDevicesResponse } from '@emberline/protocol';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from './api';
import type * as ApiModule from './api';
import { NotificationsSection } from './components/settings/NotificationsSection';
import { apiRoutes, cleanup, click, getButton, queryButton, renderDom, typeInto, waitFor } from './domRender';
import { deviceName, onNotificationOpen } from './push';

vi.mock('./api', async (original) => ({ ...(await original<typeof ApiModule>()), api: vi.fn() }));

const SETTINGS: NotificationSettingsView = {
  enabled: false,
  provider: 'ntfy',
  url: '',
  tokenConfigured: false,
  onRateLimited: true,
  onQuotaResumed: true,
  onWaitingInput: true,
  onRunFinished: false,
  onGitEvents: true,
  onNewVersion: true,
  baseUrl: '',
  quietHours: { enabled: false, from: '22:00', to: '08:00', timeZone: 'UTC' },
};

/** A browser that can subscribe, with the parts of its service worker the page uses. */
function browserWithPush() {
  let current: unknown = null;
  const subscription = {
    endpoint: 'https://push.example.test/send/abc',
    getKey: () => new Uint8Array([1, 2, 3]).buffer,
    unsubscribe: vi.fn(async () => {
      current = null;
      return true;
    }),
  };
  const registration = {
    pushManager: {
      getSubscription: async () => current,
      subscribe: vi.fn(async () => (current = subscription)),
    },
  };
  const worker = Object.assign(new EventTarget(), {
    register: vi.fn(async () => registration),
    getRegistration: async () => registration,
    ready: Promise.resolve(registration),
  });
  vi.stubGlobal('isSecureContext', true);
  vi.stubGlobal('PushManager', class {});
  vi.stubGlobal('Notification', { requestPermission: vi.fn(async () => 'granted') });
  Object.defineProperty(navigator, 'serviceWorker', { value: worker, configurable: true });
  return { worker, subscription };
}

let settings: NotificationSettingsView;
let sent: { method: string; body: unknown }[];
let answer: PushDevicesResponse;

beforeEach(() => {
  settings = { ...SETTINGS };
  sent = [];
  answer = { publicKey: 'AQID', devices: [] };
  vi.mocked(api).mockImplementation(
    apiRoutes({
      'GET /api/notifications': () => settings,
      'PATCH /api/notifications': (body) => {
        sent.push({ method: 'PATCH', body });
        settings = { ...settings, ...(body as Partial<NotificationSettingsView>) };
        return settings;
      },
      'POST /api/notifications/test': () => ({ ok: true, status: 200, error: null }),
      'GET /api/notifications/devices': () => answer,
      'POST /api/notifications/devices': async (body) => {
        sent.push({ method: 'POST', body });
        const { endpoint, name } = body as { endpoint: string; name: string };
        const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint));
        const id = Buffer.from(digest).toString('base64url');
        answer = { ...answer, devices: [{ id, name, createdAt: '2026-12-01T10:00:00.000Z' }] };
        return answer;
      },
    }),
  );
});
afterEach(async () => {
  await cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, 'serviceWorker');
});

const open = async () => {
  const view = await renderDom(createElement(NotificationsSection));
  await waitFor(() => expect(view.container.textContent).toContain('Tell me when'));
  return view.container;
};
/** The switch for this browser, once the server's key to subscribe with is there. */
const pushSwitch = async (root: Element) => {
  await waitFor(() =>
    expect((control(root, 'Notify this browser') as HTMLButtonElement | null)?.disabled).toBe(false),
  );
  return control(root, 'Notify this browser')!;
};
const control = (root: Element, label: string) =>
  root.querySelector<HTMLElement>(`[role="switch"][aria-label="${label}"]`);

describe('notifications settings', () => {
  it('offers ntfy instead of a switch that cannot work on plain HTTP', async () => {
    vi.stubGlobal('isSecureContext', false);
    const root = await open();
    expect(root.textContent).toContain('only over HTTPS');
    expect(root.textContent).toContain('Use ntfy below');
    expect(control(root, 'Notify this browser')).toBeNull();
    expect(getButton('Add an address', root)).toBeTruthy();
  });

  it('subscribes this browser with one switch', async () => {
    const { worker } = browserWithPush();
    const root = await open();
    await click(await pushSwitch(root));
    await waitFor(() =>
      expect(control(root, 'Notify this browser')!.getAttribute('aria-checked')).toBe('true'),
    );
    expect(worker.register).toHaveBeenCalledWith('/sw.js');
    expect(sent[0]).toMatchObject({
      method: 'POST',
      body: { endpoint: 'https://push.example.test/send/abc', p256dh: 'AQID', auth: 'AQID' },
    });
    expect(getButton('Send a test', root)).toBeTruthy();
  });

  it('says how to undo a block instead of failing silently', async () => {
    browserWithPush();
    vi.stubGlobal('Notification', { requestPermission: async () => 'denied' });
    const root = await open();
    await click(await pushSwitch(root));
    await waitFor(() => expect(root.textContent).toContain('Allow them in the browser’s site settings'));
    expect(sent).toEqual([]);
  });

  it('keeps an address with the link back to this Emberline, tests it and removes it', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const root = await open();
    await click(getButton('Add an address', root));
    await typeInto(root.querySelector<HTMLInputElement>('input[type="url"]')!, 'https://ntfy.sh/abc');
    await click(getButton('Save', root));
    await waitFor(() => expect(root.textContent).toContain('Address saved.'));
    expect(sent[0]!.body).toEqual({
      enabled: true,
      provider: 'ntfy',
      url: 'https://ntfy.sh/abc',
      baseUrl: window.location.origin,
    });
    await waitFor(() => expect(queryButton('Send a test', root)).toBeTruthy());
    await click(getButton('Send a test', root));
    await waitFor(() => expect(root.textContent).toContain('Test delivered.'));
    await click(getButton('Remove', root));
    await waitFor(() => expect(root.textContent).toContain('Address removed.'));
    expect(sent[1]!.body).toEqual({ enabled: false, url: '', token: null });
    await waitFor(() => expect(queryButton('Add an address', root)).toBeTruthy());
  });

  it('keeps the saved address when the field is left empty', async () => {
    settings = { ...settings, enabled: true, url: 'https://ntfy.sh/…' };
    const root = await open();
    await click(getButton('Change', root));
    const field = root.querySelector<HTMLInputElement>('input[type="url"]')!;
    expect([field.value, field.placeholder]).toEqual(['', 'Saved. Leave empty to keep it.']);
    await click(getButton('Save', root));
    await waitFor(() => expect(root.textContent).toContain('Address saved.'));
    expect(sent[0]!.body).toEqual({ enabled: true, provider: 'ntfy', baseUrl: window.location.origin });
  });

  it('saves each event at once and keeps the rare ones folded', async () => {
    const root = await open();
    await click(control(root, 'Work is ready to review')!);
    await waitFor(() => expect(sent).toEqual([{ method: 'PATCH', body: { onRunFinished: true } }]));
    expect(control(root, 'A usage limit is over')).toBeNull();
    await click(getButton('More events', root));
    expect(control(root, 'A usage limit is over')).toBeTruthy();
  });
});

describe('quiet hours', () => {
  const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const quietHours = { enabled: true, from: '22:00', to: '08:00', timeZone: here };
  const time = (root: Element, n: number) =>
    root.querySelectorAll<HTMLInputElement>('input[type="time"]')[n]!;

  it("start in this browser's time zone and save a typed time with Save", async () => {
    settings.quietHours = { ...quietHours, enabled: false, timeZone: 'Asia/Tokyo' };
    const root = await open();
    expect(time(root, 0)).toBeUndefined();
    await click(control(root, 'Quiet hours')!);
    await waitFor(() => expect(time(root, 0)?.value).toBe('22:00'));
    expect(root.textContent).toContain(`Time zone: ${here}`);
    await typeInto(time(root, 1), '07:30');
    expect(sent).toHaveLength(1);
    time(root, 1).form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent.map((s) => s.body)).toEqual([{ quietHours }, { quietHours: { ...quietHours, to: '07:30' } }]);
  });

  it('offer the time zone of this browser when it is another one', async () => {
    settings.quietHours = { ...quietHours, timeZone: 'Asia/Tokyo' };
    const root = await open();
    expect(root.textContent).toContain('Time zone: Asia/Tokyo');
    await click(getButton(`Use ${here}`, root));
    await waitFor(() => expect(queryButton(`Use ${here}`, root)).toBeNull());
    expect(sent[0]!.body).toEqual({ quietHours });
  });
});

describe('deviceName', () => {
  it.each([
    [
      'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/140 Mobile Safari/537.36',
      'Chrome on Android',
    ],
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Safari/604.1', 'Safari on iPhone'],
    ['Mozilla/5.0 (Windows NT 10.0) Chrome/140 Safari/537.36 Edg/140', 'Edge on Windows'],
    ['Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0', 'Firefox on Linux'],
  ])('%s', (userAgent, name) => {
    expect(deviceName(userAgent)).toBe(name);
  });
});

describe('the service worker', () => {
  /** Runs public/sw.js against a fake worker scope and lets the test fire its events. */
  function worker(windows: unknown[] = []) {
    const listeners = new Map<string, (event: unknown) => void>();
    const shown: { title: string; options: { body: string; tag?: string; data: { path: string } } }[] = [];
    const openWindow = vi.fn();
    const self = {
      location: { origin: 'https://ember.test' },
      addEventListener: (type: string, fn: (event: unknown) => void) => listeners.set(type, fn),
      registration: {
        showNotification: (title: string, options: never) => {
          shown.push({ title, options });
        },
      },
      clients: { matchAll: async () => windows, openWindow, claim: () => undefined },
      skipWaiting: () => undefined,
    };
    runInNewContext(readFileSync('apps/web/public/sw.js', 'utf8'), { self, URL });
    const fire = async (type: string, event: object) => {
      let work: unknown;
      listeners.get(type)!({ ...event, waitUntil: (p: unknown) => (work = p) });
      await work;
    };
    return { shown, openWindow, fire };
  }

  it('shows what was sent and never leads off this site', async () => {
    const sw = worker();
    const push = (message: object) => sw.fire('push', { data: { json: () => message } });
    await push({ title: 'Needs you: Sitemap', body: 'Which domain?', path: '/runs/r1', tag: '/runs/r1' });
    await push({ title: 'x', body: 'y', path: 'https://evil.test/a' });
    await push({ title: 'x', body: 'y', path: '//evil.test/a' });
    await sw.fire('push', { data: null });
    expect(sw.shown[0]).toMatchObject({
      title: 'Needs you: Sitemap',
      options: { body: 'Which domain?', tag: '/runs/r1', data: { path: '/runs/r1' } },
    });
    expect(sw.shown.slice(1).map((n) => n.options.data.path)).toEqual(['/', '/', '/']);
  });

  it('opens the run in the window that is there, or in a new one', async () => {
    const page = { visibilityState: 'hidden', focus: vi.fn(async () => undefined), postMessage: vi.fn() };
    const notification = { close: vi.fn(), data: { path: '/runs/r1' } };
    const withPage = worker([page]);
    await withPage.fire('notificationclick', { notification });
    expect(page.focus).toHaveBeenCalled();
    expect(page.postMessage).toHaveBeenCalledWith({ type: 'emberline:open', path: '/runs/r1' });

    const alone = worker();
    await alone.fire('notificationclick', { notification });
    expect(alone.openWindow).toHaveBeenCalledWith('/runs/r1');
  });

  it('is followed by the open app', () => {
    const { worker: container } = browserWithPush();
    const went: string[] = [];
    const stop = onNotificationOpen((path) => went.push(path));
    container.dispatchEvent(
      new MessageEvent('message', { data: { type: 'emberline:open', path: '/runs/r1' } }),
    );
    container.dispatchEvent(new MessageEvent('message', { data: { type: 'other', path: '/x' } }));
    stop();
    expect(went).toEqual(['/runs/r1']);
  });
});
