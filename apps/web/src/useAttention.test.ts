// @vitest-environment happy-dom
import type { Run } from '@emberline/protocol';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, renderDom } from './domRender';
import { useAttention } from './hooks/useAttention';
import { testRun } from './testRun';

const asks = (id: string, occurrence = 'e1') =>
  testRun(id, {
    title: `Task ${id}`,
    attention: { reason: 'question', detail: null, since: '2026-12-01T10:00:00.000Z', occurrence },
    status: { kind: 'needs_you', reason: 'question' },
  });

describe('useAttention', () => {
  afterEach(cleanup);
  function Probe({ runs }: { runs: Run[] | undefined }) {
    const { count } = useAttention(runs);
    return createElement('p', null, String(count));
  }

  it('counts what needs you in the tab title', async () => {
    const view = await renderDom(createElement(Probe, { runs: [asks('a'), testRun('b')] }));
    expect(view.container.textContent).toBe('1');
    expect(document.title).toContain('1');
    await view.rerender(createElement(Probe, { runs: [testRun('b')] }));
    expect(document.title).toBe('Emberline');
  });

  it('starts the tab title of a named install with its name', async () => {
    const Named = ({ runs }: { runs: Run[] }) => {
      useAttention(runs, 'Test');
      return null;
    };
    const view = await renderDom(createElement(Named, { runs: [asks('a')] }));
    expect(document.title).toBe('(1) Test · Emberline');
    await view.rerender(createElement(Named, { runs: [] }));
    expect(document.title).toBe('Test · Emberline');
  });
});
