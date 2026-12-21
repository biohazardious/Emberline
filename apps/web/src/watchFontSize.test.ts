// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import { watchFontSize } from './components/TerminalView';

vi.mock('@xterm/xterm', () => ({ Terminal: class {} }));
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class {} }));
vi.mock('@xterm/addon-web-links', () => ({ WebLinksAddon: class {} }));

it('a watched session gets smaller text instead of a new size, down to what can be read', () => {
  expect(watchFontSize(13, 200, 120)).toBe(13);
  expect(watchFontSize(13, 100, 120)).toBe(10.5);
  expect(watchFontSize(13, 40, 120)).toBe(9);
  // Wide again: back up from the smaller text.
  expect(watchFontSize(10, 160, 120)).toBe(13);
});
