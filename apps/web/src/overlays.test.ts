// @vitest-environment happy-dom
import { act, createElement, useRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HelpHint } from './components/ui/HelpHint';
import { cleanup, click, renderDom } from './domRender';
import { useModalFocus } from './hooks/useModalFocus';
import { inDialog } from './newTask';
import { toastInfo, Toasts } from './toast';

afterEach(async () => {
  vi.useRealTimers();
  await cleanup();
});

const escape = () =>
  act(
    async () =>
      void document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      ),
  );

function Panel({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useModalFocus(ref, onClose);
  return createElement(
    'div',
    { ref, role: 'dialog', 'aria-modal': 'true' },
    createElement(HelpHint, { topic: 'this' }, 'What it is.'),
  );
}

describe('what covers the page', () => {
  it('closes one thing with one Escape, the innermost first', async () => {
    const onClose = vi.fn();
    const { container } = await renderDom(createElement(Panel, { onClose }));
    const hint = container.querySelector<HTMLButtonElement>('button')!;
    hint.focus();
    await click(hint);
    expect(container.textContent).toContain('What it is.');
    await escape();
    expect(container.textContent).not.toContain('What it is.');
    expect(onClose).not.toHaveBeenCalled();
    await escape();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('is known to the shortcuts of the page, whatever element it is made of', async () => {
    expect(inDialog()).toBe(false);
    await renderDom(createElement(Panel, { onClose: () => undefined }));
    expect(inDialog()).toBe(true);
  });
});

it('keeps a message as long as the pointer is on it, in a region that is always there', async () => {
  vi.useFakeTimers();
  const { container } = await renderDom(createElement(Toasts));
  const region = container.querySelector('[aria-live="polite"]')!;
  expect(region.children).toHaveLength(0);
  const over = (type: string) =>
    act(async () => void region.dispatchEvent(new PointerEvent(type, { bubbles: true })));
  await act(async () => void toastInfo('Saved.'));
  await over('pointerover');
  await act(async () => vi.advanceTimersByTime(20_000));
  expect(region.textContent).toContain('Saved.');
  await over('pointerout');
  await act(async () => vi.advanceTimersByTime(2_000));
  expect(region.children).toHaveLength(0);
});
