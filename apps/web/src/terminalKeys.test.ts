// @vitest-environment happy-dom
import { createElement } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { TerminalKeys } from './components/TerminalKeys';
import { cleanup, click, getButton, renderDom, typeInto } from './domRender';

afterEach(cleanup);

it('gives a phone a real field to paste into, and an Enter key', async () => {
  const onKey = vi.fn();
  const onPaste = vi.fn();
  const { container } = await renderDom(createElement(TerminalKeys, { onKey, onPaste }));
  const field = () => container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Text to paste"]');
  expect(field()).toBeNull();
  await click(getButton('Paste', container));
  await typeInto(field()!, 'code#state\n');
  await click(getButton('Insert', container));
  expect(onPaste.mock.calls).toEqual([['code#state']]);
  expect(field()).toBeNull();
  await click(getButton('Enter', container));
  expect(onKey.mock.calls).toEqual([['\r']]);

  await click(getButton('Paste', container));
  await typeInto(field()!, 'not this');
  await click(getButton('Cancel', container));
  await click(getButton('Paste', container));
  expect(field()!.value).toBe('');
  expect(onPaste).toHaveBeenCalledTimes(1);
});
