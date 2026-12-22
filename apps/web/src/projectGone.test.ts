// @vitest-environment happy-dom
import type { Project } from '@emberline/protocol';
import { createElement } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { ProjectGate } from './components/ProjectGate';
import { cleanup, renderDom, waitFor } from './domRender';

afterEach(cleanup);

const project = (id: string) => ({ id, name: id }) as Project;
const gate = (id: string, projects: Project[] | undefined, refresh: () => Promise<void>) =>
  createElement(ProjectGate, { id, projects, refresh, children: createElement('p', null, 'its page') });

it('says that a deleted project is gone, instead of a page on which nothing can work', async () => {
  const refresh = vi.fn(() => Promise.resolve());
  const view = await renderDom(gate('old', [project('a')], refresh));
  await waitFor(() => expect(view.container.textContent).toContain('This project does not exist any more.'));
  expect(view.container.textContent).not.toContain('its page');
  expect(view.container.querySelector('a')?.getAttribute('href')).toBe('/projects');
  expect(refresh).toHaveBeenCalledOnce();
});

it('shows the page while it is not known yet: a loading list, or a project made a moment ago', async () => {
  const never = vi.fn(() => new Promise<void>(() => undefined));
  const loading = await renderDom(gate('a', undefined, never));
  expect(loading.container.textContent).toBe('its page');
  expect(never).not.toHaveBeenCalled();
  const fresh = await renderDom(gate('new', [project('a')], never));
  expect(fresh.container.textContent).toBe('its page');
  const known = await renderDom(gate('a', [project('a')], never));
  expect(known.container.textContent).toBe('its page');
  expect(never).toHaveBeenCalledOnce();
});
