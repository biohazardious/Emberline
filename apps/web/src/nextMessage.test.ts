// @vitest-environment happy-dom
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, ApiRequestError } from './api';
import type * as ApiModule from './api';
import { MessageBox } from './components/run/MessageBox';
import { NextMessageCard } from './components/run/NextMessageCard';
import { cleanup, click, getButton, queryButton, renderDom, settle, typeInto } from './domRender';
import { testRun } from './testRun';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiModule>()),
  api: vi.fn(),
}));

afterEach(async () => {
  await cleanup();
  vi.mocked(api).mockReset();
  localStorage.clear();
});

const working = testRun('r1', { state: 'working', endedAt: null });
const calls = () => vi.mocked(api).mock.calls;

describe('a message for the next turn', () => {
  it('is the only way to write to an agent that exits after its turn', async () => {
    vi.mocked(api).mockResolvedValue(undefined);
    await renderDom(createElement(MessageBox, { run: { ...working, oneShot: true }, onTask: true }));
    await typeInto(document.querySelector('textarea')!, 'also add B');
    expect(queryButton('Send')).toBeNull();
    await click(getButton('Send when finished'));
    await settle();
    expect(calls()).toEqual([['/api/runs/r1/next-message', 'PUT', { text: 'also add B' }]]);
    expect(document.querySelector('textarea')!.value).toBe('');
  });

  it('is offered beside Send for an agent that reads along, and is sent at once when it just finished', async () => {
    vi.mocked(api).mockRejectedValueOnce(new ApiRequestError(409, 'agent_finished', 'finished'));
    await renderDom(createElement(MessageBox, { run: working, onTask: false }));
    expect(queryButton('Send when finished')).toBeNull();
    await typeInto(document.querySelector('textarea')!, 'also add B');
    getButton('Send');
    await click(getButton('Send when finished'));
    await settle();
    expect(calls().map(([url]) => url)).toEqual(['/api/runs/r1/next-message', '/api/runs/r1/prompt']);
  });

  it('can be changed and taken back, and says why it was not sent', async () => {
    vi.mocked(api).mockResolvedValue(undefined);
    const message = { id: 'm 1', text: 'also add B', at: '', error: 'no session' };
    await renderDom(createElement(NextMessageCard, { run: working, message }));
    expect(document.body.textContent).toContain('Not sent');
    expect(document.body.textContent).toContain('no session');
    await cleanup();
    const cutOff = { ...message, handedOverAfter: 3 };
    await renderDom(createElement(NextMessageCard, { run: working, message: cutOff }));
    expect(document.body.textContent).toContain('Maybe sent');
    await click(getButton('Edit'));
    await typeInto(document.querySelector('textarea')!, 'also add C');
    await click(getButton('Save'));
    await settle();
    await click(getButton('Remove'));
    await settle();
    expect(calls()).toEqual([
      ['/api/runs/r1/next-message', 'PUT', { text: 'also add C', replaces: 'm 1' }],
      ['/api/runs/r1/next-message?id=m%201', 'DELETE'],
    ]);
  });
});
