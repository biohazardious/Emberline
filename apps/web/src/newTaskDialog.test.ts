// @vitest-environment happy-dom
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from './api';
import type * as ApiModule from './api';
import { NewTaskDialog } from './components/NewTaskDialog';
import { apiRoutes, cleanup, click, getButton, renderDom, typeInto, waitFor } from './domRender';
import { installDialog, testProject } from './testRun';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiModule>()),
  api: vi.fn(),
}));

const alpha = testProject('p1', 'Alpha');
const beta = testProject('p2', 'Beta');
let sent: { project: string; body: unknown }[];
const onCreated = vi.fn();

beforeEach(() => {
  installDialog();
  localStorage.clear();
  sent = [];
  onCreated.mockReset();
  const create = (project: string) => (body: unknown) => {
    sent.push({ project, body });
    return { ticket: { id: 't9', key: 'EL-9' } };
  };
  vi.mocked(api).mockImplementation(
    apiRoutes({
      'POST /api/projects/p1/factory-request': create('p1'),
      'POST /api/projects/p2/factory-request': create('p2'),
      'GET /api/factory/settings': () => ({ enabledProviders: ['claude'], personaRoutes: {} }),
    }),
  );
});
afterEach(async () => {
  await cleanup();
  vi.mocked(api).mockReset();
});

const open = (projects = [alpha, beta]) =>
  renderDom(
    createElement(NewTaskDialog, {
      projects,
      initialProjectId: 'p1',
      onClose: () => undefined,
      onCreated,
      onRunStarted: () => undefined,
    }),
  );

describe('New task', () => {
  it('starts in the open project and leads to the task it made', async () => {
    const { container } = await open();
    expect(container.querySelector<HTMLSelectElement>('select')!.value).toBe('p1');
    await typeInto(container.querySelector<HTMLTextAreaElement>('textarea')!, 'Add a dark theme');
    await click(getButton('Create task'));
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith('p1', 't9'));
    expect(sent).toMatchObject([{ project: 'p1', body: { prompt: 'Add a dark theme', autoDispatch: true } }]);
  });

  it('can go to another project', async () => {
    const { container } = await open();
    const select = container.querySelector<HTMLSelectElement>('select')!;
    await typeInto(container.querySelector<HTMLTextAreaElement>('textarea')!, 'Fix the build');
    const { act } = await import('react');
    await act(async () => {
      select.value = 'p2';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await click(getButton('Create task'));
    await waitFor(() => expect(sent[0]?.project).toBe('p2'));
  });

  it('does not ask which project when there is one', async () => {
    const { container } = await open([alpha]);
    expect([...container.querySelectorAll('label')].some((l) => l.textContent?.startsWith('Project'))).toBe(
      false,
    );
  });
});
