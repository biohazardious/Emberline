import { type RefObject, useLayoutEffect, useRef } from 'react';

/**
 * For a phone, where a list and what was opened from it take turns: the opened part starts at its
 * top, and the list comes back where it was scrolled to. Goes on the element that holds both.
 */
export function useScrollTurns(open: boolean): RefObject<HTMLDivElement | null> {
  const ref = useRef<HTMLDivElement>(null);
  const listTop = useRef(0);
  const wasOpen = useRef(open);
  // Where the list stood at the tap that opened something; hiding it scrolls the page by itself.
  useLayoutEffect(() => {
    const scroller = ref.current?.closest('.content');
    if (open || !scroller) return;
    const remember = () => {
      listTop.current = scroller.scrollTop;
    };
    scroller.addEventListener('click', remember, true);
    return () => scroller.removeEventListener('click', remember, true);
  });
  useLayoutEffect(() => {
    if (wasOpen.current === open) return;
    wasOpen.current = open;
    const scroller = ref.current?.closest('.content');
    if (!scroller) return;
    if (open) ref.current?.scrollIntoView?.({ block: 'start' });
    else scroller.scrollTop = listTop.current;
  }, [open]);
  return ref;
}
