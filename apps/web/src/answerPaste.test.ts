// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from './api';
import type * as ApiModule from './api';
import { AnswerBox } from './components/run/AnswerBox';
import { cleanup, renderDom, waitFor } from './domRender';
import { testRun } from './testRun';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiModule>()),
  api: vi.fn(),
}));
afterEach(cleanup);

it('takes a pasted picture into an answer, and leaves pasted text to the browser', async () => {
  vi.mocked(api).mockResolvedValue({ kind: 'question', text: 'Which one?', options: [], suggest: {} });
  await renderDom(createElement(AnswerBox, { run: testRun('r1'), hasOwnText: false }));
  await waitFor(() => expect(document.body.textContent).toContain('Which one?'));
  const paste = async (files: File[], text = 'short') => {
    const event = new Event('paste', { bubbles: true, cancelable: true });
    const types = files.length > 0 ? ['Files'] : ['text/plain'];
    Object.assign(event, {
      clipboardData: { types, files, items: files.map(() => ({ kind: 'file' })), getData: () => text },
    });
    await act(async () => document.querySelector('textarea')!.dispatchEvent(event));
    return event.defaultPrevented;
  };
  expect(await paste([])).toBe(false);
  expect(await paste([new File(['x'], 'screen.png', { type: 'image/png' })])).toBe(true);
  expect(document.body.textContent).toContain('.png');
  // The box would cut it off without a word.
  expect(await paste([], 'x'.repeat(20_001))).toBe(true);
  expect(document.body.textContent).toContain('pasted-text.txt');
  expect(document.querySelector('textarea')!.value).toBe('');
});
