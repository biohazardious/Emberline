import { type RefObject, useLayoutEffect } from 'react';

/**
 * Scrolls a strip of tabs or links sideways so that the selected one shows, as on a phone. It comes to
 * the middle; with `onlyWhenCut` one that shows in full stays where it is.
 */
export function useSelectedInView(
  strip: RefObject<HTMLElement | null>,
  selected: string,
  onlyWhenCut = false,
): void {
  useLayoutEffect(() => {
    const el = strip.current;
    const item = el?.querySelector<HTMLElement>(
      '[aria-selected="true"], [aria-current="page"], [data-selected]',
    );
    if (!el || !item || el.scrollWidth <= el.clientWidth) return;
    const [box, own] = [el.getBoundingClientRect(), item.getBoundingClientRect()];
    if (onlyWhenCut && own.left >= box.left && own.right <= box.right) return;
    el.scrollLeft += own.left + own.width / 2 - (box.left + box.width / 2);
  }, [strip, selected, onlyWhenCut]);
}
