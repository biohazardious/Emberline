// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, click, renderDom } from './domRender';
import { toastError, toastInfo, Toasts } from './toast';

afterEach(async () => {
  vi.useRealTimers();
  await cleanup();
});

it('keeps an error until it is closed, and shows the same one once', async () => {
  vi.useFakeTimers();
  const { container } = await renderDom(createElement(Toasts));
  await act(async () => {
    toastError('It did not work.');
    toastError('It did not work.');
    toastInfo('Saved.');
  });
  expect(container.querySelectorAll('.toast')).toHaveLength(2);
  await act(async () => void vi.advanceTimersByTime(60_000));
  expect(container.textContent).toContain('It did not work.');
  expect(container.textContent).not.toContain('Saved.');
  await click(container.querySelector('.toast-close')!);
  expect(container.querySelector('.toast')).toBeNull();
});
