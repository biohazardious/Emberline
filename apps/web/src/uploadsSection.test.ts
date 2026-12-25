// @vitest-environment happy-dom
import type { Upload } from '@emberline/protocol';
import { act, createElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api } from './api';
import type * as ApiModule from './api';
import { onOpenAssistantChat } from './assistantChat';
import { UploadsSection } from './components/settings/UploadsSection';
import {
  apiRoutes,
  choices,
  choose,
  cleanup,
  click,
  getButton,
  queryButton,
  renderDom,
  typeInto,
  waitFor,
} from './domRender';
import { matchingUploads, type UploadFilter } from './uploadFilter';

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
let linked: string[];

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
  linked = [];
  const namesOf = (body: unknown) => {
    const { urls } = body as { urls: string[] };
    return uploads.filter((x) => urls.includes(x.url)).map((x) => x.name);
  };
  vi.mocked(api).mockImplementation(
    apiRoutes({
      'GET /api/uploads': () => ({ uploads, chats: true }),
      'POST /api/uploads/delete': (body: unknown) => {
        deleted = namesOf(body);
        uploads = uploads.filter((x) => !deleted.includes(x.name));
        return { deleted: deleted.length, failed: [] };
      },
      'POST /api/uploads/download-link': (body: unknown) => {
        linked = namesOf(body);
        return { url: '/api/uploads/download/abc', missing: 0 };
      },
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

const dialog = () => document.querySelector<HTMLElement>('#upload-delete')!;
const names = (page: Element) => [...page.querySelectorAll('.upload-name')].map((x) => x.textContent);
const file = (name: string, page: Element) =>
  [...page.querySelectorAll<HTMLElement>('.upload')]
    .find((x) => x.textContent?.includes(name))!
    .querySelector<HTMLElement>(':scope > :first-child')!;
const press = (el: HTMLElement, keys: MouseEventInit = {}) =>
  act(
    async () => void el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ...keys })),
  );
const pickedNames = (page: Element) =>
  [...page.querySelectorAll('.upload[data-picked] .upload-name')].map((x) => x.textContent);

it('asks before it deletes, and says when an unfinished task needs the file', async () => {
  const page = await show();
  const button = () => page.querySelector('button[aria-label="Delete a.txt"]')!;
  await click(button());
  expect(dialog().textContent).toContain('SHO-1 is not finished and still needs this file.');
  await click(getButton('Cancel', dialog()));
  expect([dialog(), deleted]).toEqual([null, []]);
  await click(button());
  await click(getButton('Delete', dialog()));
  await waitFor(() => expect(page.textContent).toContain('2 files'));
  expect(deleted).toEqual(['a.txt']);
});

it('deletes the old files in one go, but none that is still needed', async () => {
  const page = await show();
  await click(getButton('Delete old files…', page));
  expect(dialog().textContent).toContain('Older than 30 days');
  await click(getButton('Delete', dialog()));
  await waitFor(() => expect(deleted).toEqual(['notes-3.txt']));
  await waitFor(() => expect(queryButton('Delete old files…', page)).toBeFalsy());
});

it('finds files by name, project or task, and by one choice of each kind', async () => {
  const page = await show();
  const search = page.querySelector<HTMLInputElement>('#upload-search')!;
  await typeInto(search, 'theme sho');
  expect(names(page)).toEqual(['a.txt']);
  expect(page.textContent).toContain('1 of 3 files');
  await typeInto(search, 'nothing like it');
  expect(page.textContent).toContain('No files match the filter.');
  await click(getButton('Clear filter', page));
  expect(names(page)).toHaveLength(3);
  const base = { query: '', kind: '', from: '', project: '', use: '' };
  const found = (patch: Partial<UploadFilter>) =>
    matchingUploads(uploads, { ...base, ...patch }).map((x) => x.name);
  expect(found({ kind: 'picture' })).toEqual(['logo.png']);
  expect(found({ kind: 'document', from: 'chat' })).toEqual(['notes-3.txt']);
  expect(found({ project: 'all' })).toEqual(['notes-3.txt']);
  expect(found({ use: 'needed' })).toEqual(['a.txt']);
});

it('offers only the needed files also when nothing is needed', async () => {
  uploads = uploads.map((x) => ({ ...x, neededBy: [], proposed: false }));
  const page = await show();
  await click(getButton('Filter', page));
  const field = page.querySelector<HTMLButtonElement>(
    '[aria-label="Filter by whether a file is still needed"]',
  )!;
  expect((await choices(field)).map((x) => x.label)).toEqual([
    'Needed or not',
    'Only needed',
    'Only not needed',
  ]);
  await choose(field, 'needed');
  expect(page.textContent).toContain('No files match the filter.');
  await choose(field, 'free');
  expect(names(page)).toHaveLength(3);
});

it('downloads the picked files together, and keeps them picked while another search goes on', async () => {
  const page = await show();
  const go = vi.spyOn(window.location, 'assign').mockImplementation(() => undefined);
  await click(getButton('Select files', page));
  await press(file('logo.png', page));
  await typeInto(page.querySelector<HTMLInputElement>('#upload-search')!, 'notes');
  await press(file('notes-3.txt', page));
  expect(page.querySelector('.select-bar')!.textContent).toContain('2 selected');
  expect(page.querySelector('.select-bar')!.textContent).toContain('1 not in this list');
  await click(getButton('Download', page));
  await waitFor(() => expect(go).toHaveBeenCalledWith('/api/uploads/download/abc'));
  expect(linked).toEqual(['logo.png', 'notes-3.txt']);
});

it('says how many files go and which are still needed, and can leave those out', async () => {
  const page = await show();
  await press(file('logo.png', page), { ctrlKey: true });
  await press(file('notes-3.txt', page), { shiftKey: true });
  expect(pickedNames(page)).toEqual(['logo.png', 'a.txt', 'notes-3.txt']);
  await click(getButton('Delete', page.querySelector<HTMLElement>('.select-bar')!));
  expect(dialog().textContent).toContain('Delete 3 files (3.0 KB)?');
  expect(dialog().textContent).toContain('Still needed: 1 of 3 files.');
  expect(getButton('Delete all 3', dialog())).toBeTruthy();
  await click(getButton('Keep what is needed, delete 2', dialog()));
  await waitFor(() => expect(names(page)).toEqual(['a.txt']));
  expect(deleted).toEqual(['logo.png', 'notes-3.txt']);
  expect(page.textContent).toContain('2 files deleted.');
  expect(page.querySelector('.select-bar')).toBeNull();
});
