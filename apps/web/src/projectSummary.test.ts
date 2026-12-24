// @vitest-environment happy-dom
import type { Project, ProjectSummaryResponse } from '@emberline/protocol';
import { createElement } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type * as ApiModule from './api';
import { api } from './api';
import { ProjectSummarySection } from './components/projectSettings/ProjectSummarySection';
import { cleanup, click, getButton, renderDom, typeInto, waitFor } from './domRender';

vi.mock('./api', async (original) => ({ ...(await original<typeof ApiModule>()), api: vi.fn() }));
afterEach(cleanup);

it('shows the summary, saves notes and the choice, and compares runs', async () => {
  let data: ProjectSummaryResponse = {
    mode: 'on',
    notes: '',
    text: '## Project summary\n\n- DP-1 Schema',
    estimatedTokens: 9,
    comparison: [
      {
        agent: 'codex',
        with: { runs: 2, toolCalls: 8, measuredRuns: 0, tokens: null },
        without: { runs: 0, toolCalls: 0, measuredRuns: 0, tokens: null },
      },
    ],
  };
  const patches: unknown[] = [];
  vi.mocked(api).mockImplementation(async (_url: string, method = 'GET', body?: unknown) => {
    if (method === 'PATCH') {
      patches.push(body);
      data = { ...data, ...(body as object) };
    }
    return data as never;
  });
  const { container: view } = await renderDom(
    createElement(ProjectSummarySection, { project: { id: 'p1' } as Project }),
  );
  await waitFor(() => expect(view.textContent).toContain('Every task: ~9 tokens'));
  await click(getButton('Every task: ~9 tokens', view));
  expect(view.textContent).toContain('8 tool calls, tokens not logged (runs: 2)');
  expect(view.textContent).toContain('No runs yet');

  expect(view.querySelector('pre')?.textContent).toContain('- DP-1 Schema');

  await typeInto(view.querySelector('textarea')!, 'Use SQLite.');
  await click(getButton('Save notes', view));
  await waitFor(() => expect(getButton('Save notes', view).disabled).toBe(true));
  await click(view.querySelector<HTMLInputElement>('input[value="half"]')!);
  await waitFor(() => expect(patches).toEqual([{ notes: 'Use SQLite.' }, { mode: 'half' }]));
});

it('still has notes that were not saved after another page was open', async () => {
  const data: ProjectSummaryResponse = {
    mode: 'on',
    notes: 'Stored.',
    text: '',
    estimatedTokens: 9,
    comparison: [],
  };
  vi.mocked(api).mockImplementation(async () => data as never);
  const open = async () => {
    const { container } = await renderDom(
      createElement(ProjectSummarySection, { project: { id: 'p2' } as Project }),
    );
    await waitFor(() => expect(container.textContent).toContain('~9 tokens'));
    await click(getButton('Every task: ~9 tokens', container));
    return container.querySelector('textarea')!;
  };
  const asks = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));

  await typeInto(await open(), 'Not saved yet.');
  await cleanup();
  expect(asks()).toBe(true);
  const notes = await open();
  expect(notes.value).toBe('Not saved yet.');
  await typeInto(notes, 'Stored.');
  expect(asks()).toBe(false);
});
