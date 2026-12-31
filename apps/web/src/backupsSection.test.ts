// @vitest-environment happy-dom
import type { BackupsResponse } from '@emberline/protocol';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiRequestError } from './api';
import type * as ApiModule from './api';
import { BackupsSection } from './components/settings/BackupsSection';
import {
  apiRoutes,
  choose,
  cleanup,
  click,
  getButton,
  queryButton,
  renderDom,
  typeInto,
  waitFor,
} from './domRender';

vi.mock('./api', async (original) => ({ ...(await original<typeof ApiModule>()), api: vi.fn() }));

const NAME = 'emberline-20261222T100000Z.db';
let data: BackupsResponse;
let sent: string[];
let restore: () => unknown;

beforeEach(() => {
  sent = [];
  restore = () => ({ at: '2026-12-22T12:00:00.000Z' });
  data = {
    backups: [{ name: NAME, kind: 'manual', createdAt: '2026-12-22T10:00:00.000Z', sizeBytes: 2048 }],
    schedule: { every: 'off', weekday: 0, time: '03:00', keep: 7 },
    timeZone: 'Europe/Istanbul',
    nextAt: null,
    lastError: null,
    lastRestore: null,
    manualKeep: 10,
    second: {
      place: null,
      servers: [{ id: 's1', name: 'NAS' }],
      copying: false,
      copies: 0,
      code: false,
      codeCopies: 0,
      onlyHere: [],
      lastAt: null,
      lastError: null,
    },
    activeRuns: 0,
  };
  vi.mocked(api).mockImplementation(
    apiRoutes({
      'GET /api/backups': () => data,
      'GET /api/auth/second-step': () => ({ on: false, since: null, recoveryCodesLeft: 0 }),
      'POST /api/auth/secrets-key': (body) => {
        if ((body as { password: string }).password !== 'right')
          throw new ApiRequestError(403, 'invalid_password', 'current password is incorrect');
        return { key: 'the-key' };
      },
      'POST /api/backups': () => {
        sent.push('make');
        return data;
      },
      'PATCH /api/backups/schedule': (body) => {
        sent.push(JSON.stringify(body));
        data = {
          ...data,
          schedule: { ...data.schedule, ...(body as object) },
          nextAt: '2026-12-23T00:00:00.000Z',
        };
        return data;
      },
      'PUT /api/backups/second-place': (body) => {
        sent.push(JSON.stringify(body));
        return (data = { ...data, second: { ...data.second, ...(body as object) } });
      },
      [`DELETE /api/backups/${NAME}`]: () => {
        sent.push('delete');
        return (data = { ...data, backups: [] });
      },
      [`POST /api/backups/${NAME}/restore`]: () => {
        sent.push('restore');
        return restore();
      },
    }),
  );
});
afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  await cleanup();
});

const open = async () => {
  const view = await renderDom(createElement(BackupsSection));
  await waitFor(() => expect(view.container.textContent).toContain('Made by you · 2.0 KB'));
  return view.container;
};
const dialog = () => document.querySelector<HTMLElement>('#restore-backup')!;

describe('Settings → Backups', () => {
  it('copies backups to a server too', async () => {
    const page = await open();
    const label = [...page.querySelectorAll('label')].find((l) => l.textContent === 'Copy every backup to')!;
    await choose(document.getElementById(label.htmlFor) as HTMLButtonElement, 's1');
    await typeInto(
      page.querySelector<HTMLInputElement>('input[aria-label="Folder for the copies"]')!,
      '~/copies',
    );
    await click(getButton('Try and save', page));
    await waitFor(() => expect(page.textContent).toContain('The place works.'));
    expect(sent).toEqual([JSON.stringify({ place: { kind: 'server', serverId: 's1', folder: '~/copies' } })]);
  });

  it('hands out the secrets key for the password, and says when that is wrong', async () => {
    const make = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:key');
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    const page = await open();
    await click(getButton('Download…', page));
    const type = (text: string) =>
      typeInto(page.querySelector<HTMLInputElement>('#secrets-key-password')!, text);
    await waitFor(() => expect(page.querySelector('#secrets-key-password')).not.toBeNull());
    await type('wrong');
    await waitFor(() => expect((getButton('Download', page) as HTMLButtonElement).disabled).toBe(false));
    await click(getButton('Download', page));
    await waitFor(() => expect(page.textContent).toContain('The current password is not correct.'));
    expect(make).not.toHaveBeenCalled();
    await type('right');
    await click(getButton('Download', page));
    await waitFor(() => expect(page.textContent).toContain('Downloaded.'));
    expect(await (make.mock.calls[0]![0] as Blob).text()).toBe('the-key\n');
    expect(page.querySelector('#secrets-key-password')).toBeNull();
  });

  it('makes a backup, and asks before it deletes one', async () => {
    const page = await open();
    await click(getButton('Back up now', page));
    await waitFor(() => expect(page.textContent).toContain('Backup made.'));
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const more = () => page.querySelector('button[aria-label^="More for the backup"]')!;
    await click(more());
    await click(getButton('Delete', page));
    expect(sent).toEqual(['make']);
    confirm.mockReturnValue(true);
    await click(more());
    await click(getButton('Delete', page));
    await waitFor(() => expect(page.textContent).toContain('There are no backups yet.'));
  });

  it('shows the time and the number to keep only with a schedule, and the day only for a weekly one', async () => {
    const page = await open();
    expect(page.querySelector('input[type="time"]')).toBeNull();
    const schedule = page.querySelector<HTMLElement>('form')!;
    const every = schedule.querySelector<HTMLButtonElement>('.ui-select')!;
    await choose(every, 'day');
    await waitFor(() => expect(page.querySelector('input[type="time"]')).not.toBeNull());
    expect(sent).toEqual(['{"every":"day"}']);
    // The server's time zone, not the browser's.
    expect(page.textContent).toMatch(/Next: Dec 23, 2026, 3:00\sAM \(Europe\/Istanbul\)/);
    expect(schedule.querySelectorAll('.ui-select')).toHaveLength(1);
    await choose(every, 'week');
    await waitFor(() => expect(schedule.querySelectorAll('.ui-select')).toHaveLength(2));
    expect(schedule.querySelectorAll('.ui-select')[1]!.textContent).toBe('Sunday');
  });

  it('says that the last scheduled backup failed', async () => {
    data.lastError = { at: '2026-12-22T00:00:00.000Z', message: 'Could not make the backup: disk full' };
    const page = await open();
    expect(page.querySelector('[role="alert"]')?.textContent).toContain('disk full');
  });

  it('restores only when no task runs', async () => {
    data.activeRuns = 2;
    const page = await open();
    await click(getButton('Restore…', page));
    expect(dialog().textContent).toContain('2 tasks are still running');
    expect(getButton('Restore this backup', dialog()).disabled).toBe(true);
  });

  it('shows why a restore was refused and can be tried again', async () => {
    restore = () => {
      throw new ApiRequestError(409, 'backup_damaged', 'This backup is damaged');
    };
    const page = await open();
    await click(getButton('Restore…', page));
    await click(getButton('Restore this backup', dialog()));
    await waitFor(() => expect(dialog().textContent).toContain('This backup is damaged'));
    expect(getButton('Restore this backup', dialog()).disabled).toBe(false);
  });

  it('loads the page again once Emberline is back on the restored database', async () => {
    const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => undefined);
    const page = await open();
    vi.useFakeTimers();
    await click(getButton('Restore…', page));
    await click(getButton('Restore this backup', dialog()));
    await vi.waitFor(() => expect(dialog().textContent).toContain('Emberline restarts with the backup'));
    expect(queryButton('Restore this backup', dialog())).toBeNull();
    // Still the old process: its answer names no such restore.
    await vi.advanceTimersByTimeAsync(2_100);
    expect(reload).not.toHaveBeenCalled();
    data.lastRestore = { at: '2026-12-22T12:00:00.000Z', backupCreatedAt: '2026-12-22T10:00:00.000Z' };
    await vi.advanceTimersByTimeAsync(2_100);
    expect(reload).toHaveBeenCalledOnce();
  });
});
