// @vitest-environment happy-dom
import type { Upload } from '@emberline/protocol';
import { createElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api } from './api';
import type * as ApiModule from './api';
import { onOpenAssistantChat } from './assistantChat';
import { UploadsSection } from './components/settings/UploadsSection';
import { apiRoutes, cleanup, click, getButton, queryButton, renderDom, waitFor } from './domRender';

vi.mock('./api', async (original) => ({ ...(await original<typeof ApiModule>()), api: vi.fn() }));

const upload = (n: number, patch: Partial<Upload> = {}): Upload => ({
  url: `/api/assistant/messages/${n}/files/1`,
  name: `notes-${n}.txt`,
  mimeType: 'text/plain',
  sizeBytes: 1024,
  createdAt: new Date().toISOString(),
  picture: false,
  project: { id: 'p1', name: 'Shop web' },
  from: { kind: 'chat' },
  neededBy: [],
  proposed: false,
  ...patch,
});
const OLD = '2020-01-01T10:00:00.000Z';
let uploads: Upload[];
let deleted: string[];

beforeEach(() => {
  deleted = [];
  uploads = [
    upload(1, { name: 'logo.png', mimeType: 'image/png', picture: true }),
    upload(2, {
      url: '/api/uploads/tasks/p1/1577872800000-1-a.txt',
      name: 'a.txt',
      createdAt: OLD,
      from: { kind: 'task', tickets: [{ id: 't1', projectId: 'p1', key: 'SHO-1', title: 'Add a theme' }] },
      neededBy: ['SHO-1'],
    }),
    upload(3, { createdAt: OLD, project: null }),
  ];
  const remove = (x: Upload) => [
    `DELETE ${x.url}`,
    () => {
      deleted.push(x.name);
      uploads = uploads.filter((other) => other.url !== x.url);
      return { ok: true };
    },
  ];
  vi.mocked(api).mockImplementation(
    apiRoutes({
      'GET /api/uploads': () => ({ uploads, chats: true }),
      ...Object.fromEntries(uploads.map(remove)),
    }),
  );
});
afterEach(async () => {
  vi.restoreAllMocks();
  await cleanup();
});

const show = async () => {
  const { container } = await renderDom(createElement(UploadsSection));
  await waitFor(() => expect(container.textContent).toContain('3 files'));
  return container;
};

it('shows what each file is, where it came from, and leads back there', async () => {
  const page = await show();
  const [logo, a, notes] = page.querySelectorAll('.upload');
  expect(logo!.querySelector('img')!.getAttribute('src')).toBe('/api/assistant/messages/1/files/1?view');
  expect(logo!.textContent).toContain('Shop web');
  expect(a!.querySelector('p a')!.textContent).toBe('SHO-1');
  expect(notes!.textContent).toContain('All projects');
  const opened: (string | null)[] = [];
  const stop = onOpenAssistantChat((id) => opened.push(id));
  await click(getButton("Assistant's chat", logo as HTMLElement));
  await click(getButton("Assistant's chat", notes as HTMLElement));
  stop();
  expect(opened).toEqual(['p1', null]);
});

it('asks before it deletes, and says when an unfinished task needs the file', async () => {
  const page = await show();
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  const button = () => page.querySelector('button[aria-label="Delete a.txt"]')!;
  await click(button());
  expect(confirm.mock.calls[0]![0]).toContain('SHO-1 is not finished and still needs this file.');
  expect(deleted).toEqual([]);
  confirm.mockReturnValue(true);
  await click(button());
  await waitFor(() => expect(page.textContent).toContain('2 files'));
  expect(deleted).toEqual(['a.txt']);
});

it('deletes the old files in one go, but none that is still needed', async () => {
  const page = await show();
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  await click(getButton('Delete old files…', page));
  await waitFor(() => expect(deleted).toEqual(['notes-3.txt']));
  await waitFor(() => expect(queryButton('Delete old files…', page)).toBeFalsy());
});
