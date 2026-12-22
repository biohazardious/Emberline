// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

/** A socket that opens when told and keeps what was sent. */
class FakeSocket {
  static readonly OPEN = 1;
  static last: FakeSocket;
  readyState = 0;
  sent: { visible: boolean; active: boolean }[] = [];
  onopen?: () => void;
  constructor() {
    FakeSocket.last = this;
  }
  send(data: string) {
    this.sent.push(JSON.parse(data) as FakeSocket['sent'][number]);
  }
  close() {}
}

let leave: () => void;

beforeEach(async () => {
  vi.useFakeTimers();
  vi.stubGlobal('WebSocket', FakeSocket);
  vi.resetModules();
  const { subscribeEvents } = await import('./hooks/eventHub');
  leave = subscribeEvents({ onEvent: () => undefined, onOpen: () => undefined });
  FakeSocket.last.readyState = FakeSocket.OPEN;
  FakeSocket.last.onopen?.();
});
afterEach(() => {
  leave();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const active = () => FakeSocket.last.sent.map((m) => m.active);

it('opening the page counts as a person, leaving it open does not', () => {
  expect(active()).toEqual([true]);
  vi.advanceTimersByTime(120_000);
  expect(active()).toEqual([true, false, false]);
});

it('tells core at once when someone comes back to a page left open, then once a minute', () => {
  vi.advanceTimersByTime(600_000);
  const before = active().length;
  document.dispatchEvent(new Event('pointerdown'));
  document.dispatchEvent(new Event('keydown'));
  expect(active().slice(before)).toEqual([true]);
  vi.advanceTimersByTime(60_000);
  expect(active().slice(before)).toEqual([true, true]);
});
