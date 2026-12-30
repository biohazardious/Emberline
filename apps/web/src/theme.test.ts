// @vitest-environment happy-dom
import { useQueryClient } from '@tanstack/react-query';
import { act, createElement } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { useShellTheme } from './components/sidebar/shellHelpers';
import { ThemePicker } from './components/settings/ThemePicker';
import { cleanup, click, getButton, renderDom } from './domRender';

vi.mock('./api', () => ({ api: vi.fn(() => Promise.resolve({})), errorMessage: String }));

afterEach(async () => {
  await cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

it('follows the device until another theme is chosen', async () => {
  let light = true;
  const listeners = new Set<() => void>();
  vi.spyOn(window, 'matchMedia').mockImplementation(
    () =>
      ({
        get matches() {
          return light;
        },
        addEventListener: (_: string, fn: () => void) => listeners.add(fn),
        removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
      }) as never,
  );
  const Page = () => {
    const [theme, onChange] = useShellTheme(undefined, useQueryClient());
    return createElement(ThemePicker, { theme, onChange });
  };
  await renderDom(createElement(Page));
  const shown = () => document.documentElement.dataset.theme;
  expect(shown()).toBe('dark');
  await click(getButton('Like the device'));
  expect(shown()).toBe('light');
  light = false;
  await act(async () => listeners.forEach((fn) => fn()));
  expect(shown()).toBe('dark');
  await click(getButton('Light'));
  expect(shown()).toBe('light');
  expect(listeners.size).toBe(0);
});
