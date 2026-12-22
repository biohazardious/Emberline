// @vitest-environment happy-dom
import { act, createElement, useRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, renderDom } from './domRender';
import { useModalFocus } from './hooks/useModalFocus';

afterEach(cleanup);

function Panel({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLElement>(null);
  useModalFocus(ref, onClose);
  return createElement('aside', { ref, role: 'dialog', 'aria-modal': 'true' }, 'Panel');
}
const press = (key: string) =>
  act(async () => void window.dispatchEvent(new KeyboardEvent('keydown', { key, cancelable: true })));

describe('useModalFocus', () => {
  it('moves focus into the panel, closes on Escape and gives focus back', async () => {
    const opener = document.body.appendChild(document.createElement('button'));
    opener.focus();
    const onClose = vi.fn();
    const view = await renderDom(createElement(Panel, { onClose }));
    expect(document.activeElement?.textContent).toBe('Panel');
    await press('Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
    await view.unmount();
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it('leaves the keyboard to a dialog on top of it', async () => {
    const onClose = vi.fn();
    await renderDom(createElement(Panel, { onClose }));
    const top = document.body.appendChild(document.createElement('dialog'));
    top.setAttribute('open', '');
    top.innerHTML = '<button>Sure</button>';
    top.querySelector('button')!.focus();
    await press('Escape');
    expect(onClose).not.toHaveBeenCalled();
    top.remove();
  });
});
