// @vitest-environment happy-dom
import { act, createElement, useState } from 'react';
import { afterEach, expect, it } from 'vitest';
import { RadioGroup } from './components/ui/RadioGroup';
import { cleanup, renderDom } from './domRender';

afterEach(cleanup);

function Choice({ chooseOnMove }: { chooseOnMove?: boolean }) {
  const [value, setValue] = useState('b');
  return createElement(
    RadioGroup,
    { 'aria-label': 'Letters', ...(chooseOnMove === undefined ? {} : { chooseOnMove }) },
    ['a', 'b', 'c', 'd'].map((id) =>
      createElement(
        'button',
        {
          key: id,
          type: 'button',
          role: 'radio',
          'aria-checked': value === id,
          disabled: id === 'c',
          onClick: () => setValue(id),
        },
        id,
      ),
    ),
  );
}

const press = (key: string) =>
  act(async () => {
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  });
const buttons = () => [...document.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
const chosen = () => buttons().find((b) => b.getAttribute('aria-checked') === 'true')?.textContent;
const stops = () => buttons().flatMap((b) => (b.tabIndex === 0 && !b.disabled ? [b.textContent] : []));

it('is one stop of the Tab key, and the arrows choose, past what cannot be chosen', async () => {
  await renderDom(createElement(Choice));
  expect(stops()).toEqual(['b']);
  buttons()[1]!.focus();
  await press('ArrowRight');
  expect([chosen(), document.activeElement?.textContent, stops()]).toEqual(['d', 'd', ['d']]);
  await press('ArrowDown');
  expect(chosen()).toBe('a');
  await press('ArrowLeft');
  expect(chosen()).toBe('d');
});

it('only moves where a choice does more than show something', async () => {
  await renderDom(createElement(Choice, { chooseOnMove: false }));
  buttons()[1]!.focus();
  await press('ArrowRight');
  expect([chosen(), document.activeElement?.textContent]).toEqual(['b', 'd']);
});
