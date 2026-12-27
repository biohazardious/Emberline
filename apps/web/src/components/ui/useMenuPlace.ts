import { type RefObject, useLayoutEffect } from 'react';
import { menuPlace } from './menuPlace';

/** Where the part of the page that a person sees ends: a phone may have zoomed in a little. */
const screenRight = (): number => {
  const seen = window.visualViewport;
  const page = document.documentElement.clientWidth || window.innerWidth;
  return seen ? Math.min(page, seen.offsetLeft + seen.width) : page;
};

/**
 * Keeps an open menu beside its button. It is fixed to the screen: in the page it was cut off by
 * whatever scrolls, and by a phone's edges.
 */
export function useMenuPlace(
  open: boolean,
  buttonRef: RefObject<HTMLElement | null>,
  menuRef: RefObject<HTMLElement | null>,
  align: 'left' | 'right',
): void {
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const button = buttonRef.current;
      const menu = menuRef.current;
      if (!button || !menu) return;
      // `main` ends where a phone's bottom bar begins; a menu outside it (a dialog) has the whole window.
      const main = button.closest('dialog') ? undefined : button.closest('main')?.getBoundingClientRect();
      const area = {
        left: Math.max(0, main?.left ?? 0),
        top: Math.max(0, main?.top ?? 0),
        right: Math.min(screenRight(), main?.right ?? Infinity),
        bottom: Math.min(window.innerHeight, main?.bottom ?? window.innerHeight),
      };
      const { scrollTop } = menu;
      Object.assign(menu.style, { left: '0px', top: '0px', maxHeight: '' });
      // Not always 0, 0: an ancestor with a transform moves what is fixed inside it.
      const at = menu.getBoundingClientRect();
      const to = menuPlace(button.getBoundingClientRect(), at, area, align);
      Object.assign(menu.style, {
        left: `${to.left - at.left}px`,
        top: `${to.top - at.top}px`,
        maxHeight: `${to.maxHeight}px`,
      });
      menu.scrollTop = scrollTop;
    };
    const onScroll = (event: Event) => {
      if (event.target !== menuRef.current) place();
    };
    place();
    window.addEventListener('resize', place);
    // A phone's keyboard that closes moves the button, but resizes only what is seen.
    window.visualViewport?.addEventListener('resize', place);
    document.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('resize', place);
      window.visualViewport?.removeEventListener('resize', place);
      document.removeEventListener('scroll', onScroll, true);
    };
  }, [open, align, buttonRef, menuRef]);
}
