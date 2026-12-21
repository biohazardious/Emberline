// @vitest-environment happy-dom
import type { Run } from '@emberline/protocol';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, renderDom } from './domRender';
import { newsKey, useAttention } from './hooks/useAttention';
import { testRun } from './testRun';

const asks = (id: string, occurrence = 'e1') =>
  testRun(id, {
    title: `Task ${id}`,
    attention: { reason: 'question', detail: null, since: '2026-12-01T10:00:00.000Z', occurrence },
    status: { kind: 'needs_you', reason: 'question' },
  });

describe('newsKey', () => {
  it('is only for what needs a person or waits for a review, and only until it was seen', () => {
    expect(newsKey(testRun('a'))).toBeNull();
    expect(newsKey(asks('a'))).not.toBeNull();
    expect(newsKey(testRun('a', { status: { kind: 'ready', reason: 'finished' } }))).not.toBeNull();
    expect(newsKey(testRun('a', { status: { kind: 'ready', reason: 'finished', seen: true } }))).toBeNull();
  });
  it('differs for the next question of the same run', () => {
    expect(newsKey(asks('a', 'e1'))).not.toBe(newsKey(asks('a', 'e2')));
  });
});

describe('useAttention', () => {
  const shown: { title: string; tag?: string }[] = [];
  let visibility: DocumentVisibilityState;
  beforeEach(() => {
    shown.length = 0;
    visibility = 'hidden';
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
    vi.stubGlobal('isSecureContext', true);
    vi.stubGlobal(
      'Notification',
      class {
        static permission = 'granted';
        close = () => undefined;
        constructor(title: string, options: { tag?: string }) {
          shown.push({ title, tag: options.tag });
        }
      },
    );
  });
  afterEach(async () => {
    await cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
  function Probe({ runs }: { runs: Run[] | undefined }) {
    const { count } = useAttention(runs, () => undefined);
    return createElement('p', null, String(count));
  }

  it('counts what needs you in the tab title', async () => {
    const view = await renderDom(createElement(Probe, { runs: [asks('a'), testRun('b')] }));
    expect(view.container.textContent).toBe('1');
    expect(document.title).toContain('1');
    await view.rerender(createElement(Probe, { runs: [testRun('b')] }));
    expect(document.title).toBe('Emberline');
  });

  it('notifies about news only, not about what was there on load', async () => {
    const view = await renderDom(createElement(Probe, { runs: [asks('a')] }));
    expect(shown).toEqual([]);
    await view.rerender(createElement(Probe, { runs: [asks('a'), asks('b')] }));
    expect(shown).toEqual([{ title: 'Needs you: Task b', tag: 'b' }]);
    await view.rerender(createElement(Probe, { runs: [asks('a'), asks('b')] }));
    expect(shown).toHaveLength(1);
  });

  it('stays quiet while the page is in view', async () => {
    visibility = 'visible';
    const view = await renderDom(createElement(Probe, { runs: [] }));
    await view.rerender(createElement(Probe, { runs: [asks('b')] }));
    expect(shown).toEqual([]);
  });
});
