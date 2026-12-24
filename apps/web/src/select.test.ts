// @vitest-environment happy-dom
import { act, createElement, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Select } from './components/ui/Select';
import { choices, choose, cleanup, click, renderDom } from './domRender';

afterEach(cleanup);

const option = (value: string, label: string, more: object = {}) =>
  createElement('option', { key: value, value, ...more }, label);
const changed = vi.fn();

function Colours({ start = 'red' }: { start?: string }) {
  const [value, setValue] = useState(start);
  const onChange = (chosen: string) => {
    changed(chosen);
    setValue(chosen);
  };
  return createElement(
    'label',
    null,
    'Colour',
    createElement(Select, { className: 'input', value, onChange, children: undefined }, [
      option('', 'Pick one', { disabled: true }),
      option('red', 'Red'),
      createElement('optgroup', { key: 'cold', label: 'Cold' }, [
        option('green', 'Green'),
        option('grey', 'Grey', { disabled: true }),
        option('blue', 'Blue'),
      ]),
    ]),
  );
}

const field = () => document.querySelector<HTMLButtonElement>('[role="combobox"]')!;
const active = () => document.querySelector('[data-active]')?.textContent;
const press = (key: string) =>
  act(async () => {
    field().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  });

describe('Select', () => {
  it('opens its own list, says what is chosen and takes another', async () => {
    changed.mockReset();
    await renderDom(createElement(Colours));
    expect(field().textContent).toBe('Red');
    expect((await choices(field())).map((c) => c.label)).toEqual(['Red', 'Green', 'Grey', 'Blue']);
    await click(field());
    expect(document.querySelector('[role="option"][aria-selected="true"]')?.textContent).toBe('Red');
    expect(document.querySelector('.ui-select-group')?.textContent).toBe('Cold');
    await click(field());
    await choose(field(), 'blue');
    expect(changed.mock.calls).toEqual([['blue']]);
    expect(field().textContent).toBe('Blue');
    // The label around it does not open it again.
    expect(document.querySelector('[role="listbox"]')).toBeNull();
  });

  it('leaves a prompt out of the list, and does not open for it alone', async () => {
    const prompt = createElement(
      'option',
      { key: 'p', value: '', 'data-prompt': true } as object,
      'Add one…',
    );
    const select = (more: unknown[]) =>
      createElement(Select, { value: '', onChange: changed, children: undefined }, [
        prompt,
        ...more,
      ] as never);
    await renderDom(select([option('a', 'A')]));
    expect(field().textContent).toBe('Add one…');
    expect((await choices(field())).map((c) => c.label)).toEqual(['A']);
    await cleanup();
    await renderDom(select([]));
    expect(field().disabled).toBe(true);
  });

  it('shows the text before a choice, which is no choice itself', async () => {
    await renderDom(createElement(Colours, { start: '' }));
    expect(field().textContent).toBe('Pick one');
    expect((await choices(field())).map((c) => c.value)).not.toContain('');
  });

  it('works with the keys alone and passes over what cannot be chosen', async () => {
    changed.mockReset();
    await renderDom(createElement(Colours));
    await press('ArrowDown');
    expect(active()).toBe('Red');
    await press('ArrowDown');
    await press('ArrowDown');
    expect(active()).toBe('Blue');
    expect(field().getAttribute('aria-activedescendant')).toBe(document.querySelector('[data-active]')!.id);
    await press('Home');
    await press('g');
    expect(active()).toBe('Green');
    await press('Enter');
    expect(changed.mock.calls).toEqual([['green']]);
  });

  it('closes with Escape, which goes no further, and with a press elsewhere', async () => {
    changed.mockReset();
    const outside = vi.fn();
    await renderDom(createElement('div', { onKeyDown: outside }, createElement(Colours)));
    await press('Enter');
    await press('Escape');
    expect(document.querySelector('[role="listbox"]')).toBeNull();
    expect(outside).not.toHaveBeenCalled();
    await click(field());
    await act(async () => {
      document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    });
    expect(document.querySelector('[role="listbox"]')).toBeNull();
    expect(changed).not.toHaveBeenCalled();
  });
});
