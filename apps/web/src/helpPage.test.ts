// @vitest-environment happy-dom
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from './api';
import type * as ApiModule from './api';
import { HELP, helpText } from './components/help/content';
import { HELP_TOPICS, helpPath, helpTopicFor, searchHelp } from './components/help/topics';
import { SETTINGS_SECTIONS } from './components/settings/sections';
import { apiRoutes, cleanup, renderDom, typeInto } from './domRender';
import { HelpPage } from './pages/HelpPage';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiModule>()),
  api: vi.fn(),
}));

beforeEach(() => {
  vi.mocked(api).mockImplementation(apiRoutes({}));
});
afterEach(cleanup);

const help = (path: string, projectId: string | null = 'p1') =>
  renderDom(createElement(HelpPage, { projectId }), { path });
const topicNames = (root: ParentNode) =>
  [...root.querySelectorAll('.settings-nav-list a')].map((a) => a.textContent?.trim());

describe('the help topics', () => {
  it('each say something, and lead only to settings that exist', () => {
    const sections = new Set<string>(SETTINGS_SECTIONS.map((s) => s.id));
    for (const { id } of HELP_TOPICS) {
      expect(HELP[id].sections.length, id).toBeGreaterThan(0);
      for (const link of HELP[id].links ?? []) {
        if (!('to' in link) || !link.to.startsWith('/settings')) continue;
        const tab = new URLSearchParams(link.to.split('?')[1]).get('tab');
        expect(sections.has(tab ?? ''), `${id}: ${link.to}`).toBe(true);
      }
    }
  });

  it('are found by their other names first, then by what they say', () => {
    expect(searchHelp('glossary').map((x) => x.id)).toEqual(['words']);
    expect(searchHelp('EMBERLINE_BIND')).toEqual([]);
    expect(searchHelp('emberline_bind', helpText).map((x) => x.id)).toEqual(['problems']);
    expect(searchHelp('merge', helpText)[0]!.id).toBe('words');
    expect(searchHelp('  ')).toEqual([]);
  });

  it.each([
    ['/', '', 'home'],
    ['/runs/r1', '', 'run'],
    ['/runs/r1', 'view=changes', 'review'],
    ['/projects/p1/git', '', 'git'],
    ['/settings', 'tab=notifications', 'phone'],
    ['/settings', 'tab=certificates', undefined],
    ['/projects', '', undefined],
  ])('start from the page %s?%s', (location, search, topic) => {
    expect(helpTopicFor(location, search)).toBe(topic);
  });
});

describe('the Help page', () => {
  it('shows the topic of its address, and the first one without', async () => {
    const { container } = await help(helpPath('git'));
    expect(container.querySelector('[aria-current="page"]')?.textContent).toBe('Git and releases');
    expect(container.textContent).toContain('Git keeps the history of your project.');
    await cleanup();
    const first = await help('/help?topic=gone');
    expect(first.container.textContent).toContain('From a wish to finished work');
  });

  it('searches all that is written, and says when nothing has the words', async () => {
    const { container } = await help('/help');
    expect(topicNames(container)).toHaveLength(HELP_TOPICS.length);
    const field = container.querySelector<HTMLInputElement>('input[type="search"]')!;
    await typeInto(field, 'tailscale');
    expect(topicNames(container)).toEqual(['Phone and notifications']);
    await typeInto(field, 'zebra');
    expect(topicNames(container)).toEqual([]);
    expect(container.textContent).toContain('No topic has these words.');
  });

  it('leads to pages of the open project, and leaves those links out without one', async () => {
    const hrefs = (root: ParentNode) => [...root.querySelectorAll('a')].map((a) => a.getAttribute('href'));
    const { container } = await help(helpPath('git'));
    expect(hrefs(container)).toContain('/projects/p1/git');
    await cleanup();
    const without = await help(helpPath('git'), null);
    expect(hrefs(without.container).some((h) => h?.startsWith('/projects/'))).toBe(false);
  });
});
