// @vitest-environment happy-dom
import type { TerminalInfo } from '@emberline/protocol';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from './api';
import { cleanup, click, renderDom, waitFor } from './domRender';
import { ProjectShells } from './components/ProjectShells';
import { TerminalPage } from './pages/TerminalPage';
import { pageBefore, rememberPage, terminalTitle } from './terminalPage';
import { targetLabel } from './components/projectStatus/targetLabel';

vi.mock('./api', async (original) => ({ ...(await original<object>()), api: vi.fn() }));
vi.mock('./components/TerminalView', () => ({ TerminalView: () => null }));

const terminal: TerminalInfo = {
  id: 't1',
  title: 'Update Claude',
  kind: 'shell',
  projectId: null,
  runId: null,
  status: 'running',
  exitCode: null,
  createdAt: '2026-12-24T00:00:00.000Z',
};
let busy = false;
const deleted = () => vi.mocked(api).mock.calls.some(([, method]) => method === 'DELETE');
const button = (selector: string) => document.querySelector<HTMLElement>(selector)!;

beforeEach(() => {
  sessionStorage.clear();
  vi.mocked(api).mockReset();
  vi.mocked(api).mockImplementation((async (url: string) =>
    url === '/api/terminals'
      ? [terminal]
      : url.endsWith('/activity')
        ? { busy }
        : { ok: true }) as typeof api);
});
afterEach(cleanup);

const open = async () => {
  await renderDom(createElement(TerminalPage, { id: 't1' }), { path: '/terminals/t1' });
  await waitFor(() => expect(button('#end-terminal')).not.toBeNull());
};

describe('a terminal page', () => {
  it('leads back to the page before it and leaves the terminal alone', async () => {
    rememberPage('/settings?tab=general');
    rememberPage('/terminals/t1');
    await open();
    expect(button('#terminal-back').getAttribute('href')).toBe('/settings?tab=general');
    await click(button('#terminal-back'));
    expect(location.pathname + location.search).toBe('/settings?tab=general');
    expect(deleted()).toBe(false);
  });

  it('ends an idle shell at once', async () => {
    busy = false;
    rememberPage('/projects');
    await open();
    await click(button('#end-terminal'));
    await waitFor(() => expect(location.pathname).toBe('/projects'));
    expect(deleted()).toBe(true);
  });

  it('asks first while something runs in it', async () => {
    busy = true;
    await open();
    await click(button('#end-terminal'));
    await waitFor(() => expect(button('#end-terminal-dialog')).not.toBeNull());
    expect(deleted()).toBe(false);
    await click(button('#end-terminal-dialog .danger'));
    await waitFor(() => expect(deleted()).toBe(true));
  });

  it('opens one shell when the button is pressed twice', async () => {
    await renderDom(createElement(ProjectShells, { projectId: 'p1' }));
    let opened = 0;
    const other = vi.mocked(api).getMockImplementation()!;
    vi.mocked(api).mockImplementation(((url: string, method?: 'POST', body?: unknown) => {
      if (method !== 'POST') return other(url, method, body);
      opened += 1;
      return new Promise(() => undefined);
    }) as typeof api);
    await click(button('#new-shell'));
    expect(button('#new-shell').textContent).toBe('Opening…');
    expect(button('#new-claude')).toHaveProperty('disabled', true);
    await click(button('#new-shell'));
    expect(opened).toBe(1);
  });

  it('asks in the list of shells too', async () => {
    busy = true;
    await renderDom(createElement(ProjectShells, { projectId: 'p1' }));
    await waitFor(() => expect(button('.list .icon-btn')).not.toBeNull());
    await click(button('.list .icon-btn'));
    await waitFor(() => expect(button('#end-terminal-dialog')).not.toBeNull());
    expect(deleted()).toBe(false);
    await click(button('#end-terminal-dialog .danger'));
    await waitFor(() => expect(deleted()).toBe(true));
    await waitFor(() => expect(button('#end-terminal-dialog')).toBeNull());
  });

  it('says when it was ended in another window', async () => {
    await open();
    expect(document.querySelector('.terminal-ended')).toBeNull();
    vi.mocked(api).mockImplementation((async () => []) as typeof api);
    await waitFor(() => expect(document.querySelector('.terminal-ended')).not.toBeNull(), 8_000);
    expect(document.querySelector('#end-terminal')).toBeNull();
    expect(button('#terminal-back')).not.toBeNull();
  }, 10_000);

  it('knows a way back without a page before it', () => {
    expect(pageBefore({ projectId: 'p1' })).toBe('/projects/p1/code?view=shells');
    expect(pageBefore({ projectId: null })).toBe('/settings?tab=providers');
  });

  it('has a plain title, also for a terminal from an older version', () => {
    expect(terminalTitle('📦 Update · Claude')).toBe('Update Claude');
    expect(terminalTitle('🔑 Login · Codex')).toBe('Sign in to Codex');
    expect(terminalTitle('Shell · shop')).toBe('Shell · shop');
    expect(terminalTitle('Shell · workspaces')).toBe('Shell');
  });
});

it("a run's workspace keeps the title a person wrote", () => {
  const label = 'ACT-20: Check the app in the browser';
  expect(targetLabel({ kind: 'worktree', label })).toBe(label);
});
