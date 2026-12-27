import { type RefObject, useEffect, useRef } from 'react';
import { trapTab } from '../focusTrap';

/**
 * The keyboard of a panel that covers the page (`aria-modal`): focus moves to `first`, or to the
 * panel, when it opens; Tab stays in it; Escape closes it; closing gives focus back.
 */
export function useModalFocus(
  panel: RefObject<HTMLElement | null>,
  onClose: () => void,
  first?: RefObject<HTMLElement | null>,
): void {
  // Mount-only: a parent re-render must not move the focus. `onClose` is read through a ref.
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const root = panel.current;
    if (first?.current) first.current.focus();
    else if (root && !root.contains(opener)) {
      root.tabIndex = -1;
      root.focus({ preventScroll: true });
    }
    const onKey = (e: KeyboardEvent) => {
      // A dialog opened on top of the panel has a keyboard of its own.
      const active = document.activeElement?.closest('dialog[open], [aria-modal="true"]');
      if (active && active !== panel.current) return;
      // What is open inside the panel closed on this one already.
      if (e.key === 'Escape' && e.defaultPrevented) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        closeRef.current();
      } else trapTab(panel.current, e);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      opener?.focus();
    };
  }, [panel, first]);
}
