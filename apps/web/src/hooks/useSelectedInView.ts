import { type RefObject, useLayoutEffect } from 'react';

/** Scrolls a strip of tabs or links sideways so that the selected one shows, as on a phone. */
export function useSelectedInView(strip: RefObject<HTMLElement | null>, selected: string): void {
  useLayoutEffect(() => {
    const el = strip.current;
    const item = el?.querySelector<HTMLElement>('[aria-selected="true"], [aria-current="page"]');
    if (!el || !item || el.scrollWidth <= el.clientWidth) return;
    const [box, own] = [el.getBoundingClientRect(), item.getBoundingClientRect()];
    el.scrollLeft += own.left + own.width / 2 - (box.left + box.width / 2);
  }, [strip, selected]);
}
