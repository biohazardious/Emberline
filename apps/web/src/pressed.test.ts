// @vitest-environment happy-dom
import { createElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WorkingNotice } from './components/WorkingNotice';
import { cleanup, click, renderDom, waitFor } from './domRender';
import { pressWaitsFor } from './pressed';

let button: HTMLButtonElement;
beforeEach(() => {
  button = document.createElement('button');
  document.body.append(button);
});
afterEach(async () => {
  button.remove();
  await cleanup();
  vi.useRealTimers();
});
const later = () => {
  let done!: () => void;
  const answer = new Promise<void>((resolve) => (done = resolve));
  return { answer, done };
};

it('marks what was pressed until every request it sent is answered', async () => {
  await renderDom(createElement(WorkingNotice));
  const [first, second] = [later(), later()];
  button.onclick = () => {
    void pressWaitsFor(first.answer);
    void pressWaitsFor(second.answer);
  };
  await click(button);
  expect(button.getAttribute('aria-busy')).toBe('true');
  first.done();
  await first.answer;
  expect(button.getAttribute('aria-busy')).toBe('true');
  second.done();
  await waitFor(() => expect(button.hasAttribute('aria-busy')).toBe(false));
});

it('says so in sight when the button is gone, and nothing of a request nobody pressed for', async () => {
  const { container } = await renderDom(createElement(WorkingNotice));
  const { answer, done } = later();
  button.onclick = () => {
    void pressWaitsFor(answer);
    button.remove();
  };
  await click(button);
  expect(container.textContent).toBe('');
  await waitFor(() => expect(container.querySelector('.working-notice')?.textContent).toBe('One moment…'));
  done();
  await waitFor(() => expect(container.textContent).toBe(''));
  void pressWaitsFor(new Promise(() => undefined));
  await new Promise((resolve) => setTimeout(resolve, 800));
  expect(container.textContent).toBe('');
});
