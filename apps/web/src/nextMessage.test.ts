// @vitest-environment happy-dom
import type { Run } from '@emberline/protocol';
import { act, createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadDraft } from './answer';
import { api, ApiRequestError } from './api';
import type * as ApiModule from './api';
import { MessageBox } from './components/run/MessageBox';
import { NextMessageCard } from './components/run/NextMessageCard';
import { RunDock } from './components/run/RunDock';
import {
  cleanup,
  click,
  getButton,
  pickFiles,
  queryButton,
  renderDom,
  settle,
  typeInto,
  waitFor,
} from './domRender';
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

  it('goes with files, also without a word, and not as a message that waits', async () => {
    vi.mocked(api).mockResolvedValue(undefined);
    await renderDom(createElement(MessageBox, { run: working, onTask: false }));
    expect(getButton('Send').disabled).toBe(true);
    await pickFiles(document.querySelector<HTMLInputElement>('input[type="file"]')!, [
      new File(['x'], 'broken.png', { type: 'image/png' }),
    ]);
    expect(document.body.textContent).toContain('broken.png');
    expect(queryButton('Send when finished')).toBeNull();
    await click(getButton('Send'));
    await waitFor(() => expect(calls()).toHaveLength(1));
    expect(calls()[0]).toEqual([
      '/api/runs/r1/prompt',
      'POST',
      { text: '', attachments: [expect.objectContaining({ name: 'broken.png' })] },
    ]);
    await waitFor(() => expect(document.body.textContent).not.toContain('broken.png'));
  });

  it('keeps its files while another page is looked at, until it is sent', async () => {
    vi.mocked(api).mockResolvedValue(undefined);
    const box = createElement(MessageBox, { run: working, onTask: false });
    await renderDom(box);
    await pickFiles(document.querySelector<HTMLInputElement>('input[type="file"]')!, [
      new File(['x'], 'screen.png', { type: 'image/png' }),
    ]);
    await cleanup();
    await renderDom(createElement(MessageBox, { run: { ...working, id: 'r2' }, onTask: false }));
    expect(document.body.textContent).not.toContain('screen.png');
    await cleanup();
    await renderDom(box);
    expect(document.body.textContent).toContain('screen.png');
    await click(getButton('Send'));
    await waitFor(() => expect(document.body.textContent).not.toContain('screen.png'));
    await cleanup();
    await renderDom(box);
    expect(document.body.textContent).not.toContain('screen.png');
  });

  it('keeps what is typed while a message is on its way', async () => {
    let arrived = () => {};
    vi.mocked(api).mockReturnValueOnce(new Promise<void>((resolve) => (arrived = resolve)));
    await renderDom(createElement(MessageBox, { run: working, onTask: false }));
    await typeInto(document.querySelector('textarea')!, 'add B');
    await click(getButton('Send'));
    await typeInto(document.querySelector('textarea')!, 'add B\nand C');
    arrived();
    await settle();
    expect(calls()[0]?.[2]).toEqual({ text: 'add B' });
    expect(document.querySelector('textarea')!.value).toBe('and C');
    expect(loadDraft('r1')).toBe('and C');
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

  it('takes no files while it can only wait, and says so', async () => {
    await renderDom(createElement(MessageBox, { run: { ...working, oneShot: true }, onTask: true }));
    const box = document.querySelector('textarea')!;
    const give = async (type: string, key: string, files: File[], text = '') => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      const types = files.length > 0 ? ['Files'] : ['text/plain'];
      Object.assign(event, { [key]: { types, files, items: [], getData: () => text } });
      await act(async () => void box.dispatchEvent(event));
      return event.defaultPrevented;
    };
    const picture = [new File(['x'], 'screen.png', { type: 'image/png' })];
    expect(await give('paste', 'clipboardData', picture)).toBe(true);
    expect(document.body.textContent).toContain('Files can only be sent once the agent has finished');
    // Else the browser would open it and leave Emberline.
    expect(await give('dragover', 'dataTransfer', picture)).toBe(true);
    expect(await give('drop', 'dataTransfer', picture)).toBe(true);
    expect(await give('paste', 'clipboardData', [], 'short')).toBe(false);
    expect(await give('paste', 'clipboardData', [], 'x'.repeat(20_001))).toBe(true);
    expect(document.body.textContent).toContain('too long for a message that waits');
  });

  it('keeps a change to the waiting message, also when the agent got the old one meanwhile', async () => {
    vi.mocked(api).mockImplementation(async (url) => (url === '/api/runs' ? [] : undefined) as never);
    const message = { id: 'm1', text: 'also add B', at: '', error: null };
    const dock = (run: Run) =>
      createElement(RunDock, { run, onTask: false, pinRef: { current: null }, handoff: false });
    await renderDom(dock({ ...working, nextMessage: message }));
    await click(getButton('Edit'));
    await typeInto(document.querySelector('.next-message textarea')!, 'also add B and C');
    await cleanup();
    const page = await renderDom(dock({ ...working, nextMessage: message }));
    expect(document.querySelector<HTMLTextAreaElement>('.next-message textarea')!.value).toBe(
      'also add B and C',
    );

    await page.rerender(dock(working));
    expect(document.querySelector('.next-message')).toBeNull();
    expect(document.querySelector<HTMLTextAreaElement>('#run-message')!.value).toBe('also add B and C');
    expect(loadDraft('r1')).toBe('also add B and C');
    expect(loadDraft('next-r1')).toBe('');
  });
});
