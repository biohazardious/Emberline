import { type RefObject, useEffect, useLayoutEffect, useRef } from 'react';

/** How long a page that is still loading may take to get as long as it was. */
const RESTORE_MS = 2_000;

/**
 * Whether the browser's Back or Forward made the last move. Listened for from the start: a window calls
 * its listeners in the order they came, and the router's own already changes the page.
 */
let returning = false;
if (typeof window !== 'undefined') {
  window.addEventListener('popstate', () => {
    returning = true;
  });
  // The router's event for a link; a Back that changed only the query does not count for the next page.
  window.addEventListener('pushState', () => {
    returning = false;
  });
}

/**
 * Where a page is scrolled to. One that is opened starts at its top; one that the browser's Back or
 * Forward returns to stands where it was left. Only another `path` counts as another page: a filter, a
 * view or an opened drawer changes the query and leaves the scroll alone.
 */
export function usePageScroll(path: string): RefObject<HTMLElement | null> {
  const ref = useRef<HTMLElement>(null);
  const left = useRef(new Map<string, number>());
  const current = useRef(path);

  useEffect(() => {
    const scroller = ref.current;
    if (!scroller) return;
    const remember = () => left.current.set(current.current, scroller.scrollTop);
    scroller.addEventListener('scroll', remember, { passive: true });
    return () => scroller.removeEventListener('scroll', remember);
  }, []);

  useLayoutEffect(() => {
    const back = returning;
    returning = false;
    const scroller = ref.current;
    if (!scroller || current.current === path) return;
    current.current = path;
    const top = back ? (left.current.get(path) ?? 0) : 0;
    scroller.scrollTop = top;
    if (scroller.scrollTop >= top) return;

    // The page is not as long yet. Whoever scrolls meanwhile stays where they are.
    const observer = new MutationObserver(() => {
      scroller.scrollTop = top;
      if (scroller.scrollTop >= top) stop();
    });
    const stop = () => {
      observer.disconnect();
      clearTimeout(timer);
      for (const type of ['wheel', 'touchstart', 'keydown', 'pointerdown'])
        scroller.removeEventListener(type, stop);
    };
    const timer = setTimeout(stop, RESTORE_MS);
    for (const type of ['wheel', 'touchstart', 'keydown', 'pointerdown'])
      scroller.addEventListener(type, stop, { passive: true });
    observer.observe(scroller, { childList: true, subtree: true });
    return stop;
  }, [path]);

  return ref;
}
