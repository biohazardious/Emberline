// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TerminalView } from './components/TerminalView';
import { cleanup, renderDom, waitFor } from './domRender';
import { setTerminalReader } from './terminalReader';

const term = vi.hoisted(() => ({
  type: (_: string): void => undefined,
  options: {} as object,
  onKey: (_: KeyboardEvent): boolean => true,
}));
vi.mock('@xterm/xterm', () => ({
  Terminal: class {
    cols = 80;
    rows = 24;
    options: object;
    constructor(options: object) {
      this.options = term.options = options;
    }
    loadAddon() {}
    open() {}
    attachCustomKeyEventHandler(handler: (e: KeyboardEvent) => boolean) {
      term.onKey = handler;
    }
    focus() {}
    reset() {}
    resize() {}
    dispose() {}
    write(_: string, done?: () => void) {
      done?.();
    }
    onData(listener: (data: string) => void) {
      term.type = listener;
      return { dispose: () => undefined };
    }
    onResize() {
      return { dispose: () => undefined };
    }
  },
}));
vi.mock('@xterm/addon-fit', () => ({
  FitAddon: class {
    fit() {}
    proposeDimensions() {}
  },
}));
vi.mock('@xterm/addon-web-links', () => ({ WebLinksAddon: class {} }));
vi.mock('./liveAuth', () => ({
  afterSocketClose: () => new Promise(() => undefined),
  signalSignedOut: () => undefined,
}));

const sockets: Socket[] = [];
class Socket {
  static OPEN = 1;
  readyState = 0;
  sent: unknown[] = [];
  onmessage?: (event: { data: string }) => void;
  onclose?: (event: { code: number }) => void;
  constructor() {
    sockets.push(this);
  }
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close() {}
}
const input = () => sockets[0]!.sent.filter((m) => (m as { type: string }).type === 'input');

beforeEach(() => {
  sockets.length = 0;
  localStorage.clear();
  vi.stubGlobal('WebSocket', Socket);
});
afterEach(async () => {
  await cleanup();
  vi.unstubAllGlobals();
});

it('keeps what is typed while it connects, and says that typing is lost while it reconnects', async () => {
  const { container } = await renderDom(createElement(TerminalView, { terminalId: 't' }));
  expect(container.textContent).toContain('Connecting…');
  term.type('ls');
  term.type('\r');
  const socket = sockets[0]!;
  expect(socket.sent).toEqual([]);
  await act(async () => {
    socket.readyState = 1;
    socket.onmessage?.({
      data: JSON.stringify({ type: 'snapshot', data: '', cols: 80, rows: 24, status: 'running' }),
    });
  });
  await waitFor(() => expect(container.textContent).not.toContain('Connecting…'));
  expect(input()).toEqual([{ type: 'input', data: 'ls\r' }]);
  term.type('x');
  expect(input()).toHaveLength(2);
  await act(async () => {
    socket.readyState = 3;
    socket.onclose?.({ code: 1006 });
  });
  expect(container.textContent).toContain('What you type now is not sent.');
});

it('keeps a text for screen readers where that is on', async () => {
  await renderDom(createElement(TerminalView, { terminalId: 't' }));
  expect(term.options).toMatchObject({ screenReaderMode: false });
  await cleanup();
  setTerminalReader(true);
  const { container } = await renderDom(createElement(TerminalView, { terminalId: 't' }));
  expect(term.options).toMatchObject({ screenReaderMode: true });
  expect(container.querySelector('[aria-label="Terminal"]')).not.toBeNull();
});

it('is left with Ctrl+Shift+Enter, as Tab belongs to the program', async () => {
  const { container } = await renderDom(createElement(TerminalView, { terminalId: 't' }));
  const press = (init: KeyboardEventInit) => term.onKey(new KeyboardEvent('keydown', init));
  expect(press({ key: 'Tab' })).toBe(true);
  expect(press({ key: 'Enter' })).toBe(true);
  expect(press({ key: 'Enter', ctrlKey: true, shiftKey: true })).toBe(false);
  const hint = container.querySelector('p[tabindex="-1"]');
  expect(document.activeElement).toBe(hint);
  expect(hint?.textContent).toContain('Ctrl+Shift+Enter');
});
