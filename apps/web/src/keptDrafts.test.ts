// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, renderDom } from './domRender';
import { forgetUnder, isKept, keep, type KeptForm, useKeptForm, useUnsaved } from './keptDrafts';

const KEY = 'settings/servers/new';
const saved = { name: 'Home', port: '22' };
let form: KeptForm<typeof saved>;
let unsaved: string[];
function Form({ value }: { value: typeof saved }) {
  form = useKeptForm(KEY, value);
  unsaved = useUnsaved('settings/');
  return null;
}
const show = (value = saved) => renderDom(createElement(Form, { value }));

afterEach(async () => {
  await cleanup();
  keep(KEY, null);
});

describe('a form that keeps what was typed', () => {
  it('holds only what differs from what is saved, and names its section', async () => {
    await show();
    await act(async () => form.set({ port: '2222' }));
    expect(form.values).toEqual({ name: 'Home', port: '2222' });
    expect(form.changed).toEqual({ port: '2222' });
    expect(unsaved).toEqual(['servers']);
    await act(async () => form.set({ port: '22' }));
    expect(form.dirty).toBe(false);
    expect(unsaved).toEqual([]);
  });

  it('shows it again after its page was closed', async () => {
    await show();
    await act(async () => form.set({ name: 'Office' }));
    await cleanup();
    await show();
    expect(form.values.name).toBe('Office');
    await act(async () => form.forget());
    expect(form.values).toEqual(saved);
  });

  it('is clean once what was typed is what is saved', async () => {
    const view = await show();
    await act(async () => form.set({ name: 'Office' }));
    await view.rerender(createElement(Form, { value: { ...saved, name: 'Office' } }));
    expect(form.dirty).toBe(false);
    expect(isKept(KEY)).toBe(false);
  });

  it('forgets everything typed for something that is deleted, and nothing else', async () => {
    await show();
    await act(async () => {
      form.set({ name: 'Office' });
      keep('project/p1/agents/notes', 'text');
      keep('project/p1/repository/branch', { branch: 'x' });
      forgetUnder('project/p1/');
    });
    expect(isKept('project/p1/agents/notes') || isKept('project/p1/repository/branch')).toBe(false);
    expect(form.values.name).toBe('Office');
  });

  it('keeps what was typed while the save was on its way', async () => {
    await show();
    await act(async () => form.set({ name: 'Office' }));
    const sent = form.changed;
    await act(async () => form.set({ name: 'Office 2' }));
    await act(async () => form.forget(sent));
    expect(form.values.name).toBe('Office 2');
  });
});
