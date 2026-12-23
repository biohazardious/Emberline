// @vitest-environment happy-dom
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Modal } from './components/ui/Modal';
import { cleanup, renderDom } from './domRender';

afterEach(async () => {
  await cleanup();
  vi.restoreAllMocks();
});

/** As browsers do: the focus goes to the first button, whatever had it. */
const openLikeABrowser = () =>
  vi.spyOn(HTMLDialogElement.prototype, 'showModal').mockImplementation(function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
    this.querySelector('button')!.focus();
  });
const dialog = (field: object) =>
  createElement(Modal, {
    id: 'm',
    title: 'New group',
    onClose: () => undefined,
    children: createElement('input', { id: 'name', ...field }),
  });

describe('Modal', () => {
  it('starts in the field that asks for the focus, and gives it back to the opener', async () => {
    openLikeABrowser();
    const opener = document.body.appendChild(document.createElement('button'));
    opener.focus();
    const view = await renderDom(dialog({ autoFocus: true }));
    expect(document.activeElement?.id).toBe('name');
    await view.unmount();
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it('leaves the focus to the browser when no field asks for it', async () => {
    openLikeABrowser();
    await renderDom(dialog({}));
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Close');
  });
});
