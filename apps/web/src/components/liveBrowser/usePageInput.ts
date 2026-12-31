import type { BrowserKeyPress } from '@emberline/protocol';
import {
  type ClipboardEvent,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from 'react';
import { screenshotPoint } from '../../containerPreview';

/** A turn of the wheel or a swipe at a place, all in pixels of the screenshot. */
export interface PageScroll {
  x: number;
  y: number;
  dx: number;
  dy: number;
}

export interface PageInput {
  onScroll: (scroll: PageScroll) => void;
  onKey: (press: BrowserKeyPress) => void;
  onText: (text: string) => void;
}

/** Keys that are no character and mean something on a page. Tab leaves the picture, Escape is Emberline's. */
const NAMED_KEYS = new Set([
  'Enter',
  'Backspace',
  'Delete',
  'Home',
  'End',
  'PageUp',
  'PageDown',
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
]);
/** What a wheel that counts in lines or pages turns, in pixels. */
const WHEEL_UNIT = [1, 40, 600];
/** Less than this is a tap with an unsteady finger. */
const SWIPE_PX = 6;

/** The press as the page is to get it; null for one that stays with Emberline or the person's own browser. */
export function pageKey(
  e: Pick<globalThis.KeyboardEvent, 'key' | 'ctrlKey' | 'altKey' | 'metaKey' | 'shiftKey'>,
  altGraph = false,
): BrowserKeyPress | null {
  const character = [...e.key].length === 1;
  // AltGr types a character, though it counts as Ctrl and Alt on some systems.
  if (!(character && altGraph) && (e.ctrlKey || e.altKey || e.metaKey)) return null;
  if (character) return { key: e.key };
  if (!NAMED_KEYS.has(e.key)) return null;
  return { key: e.key, ...(e.shiftKey && { shift: true }) };
}

/**
 * Typing, the wheel and swipes on the picture of a page go to that page, once the picture was clicked.
 * Until then they are Emberline's own, so that the picture never stops the page around it from scrolling.
 */
export function usePageInput(picture: RefObject<HTMLImageElement | null>, input: PageInput | null) {
  const [active, setActive] = useState(false);
  const latest = useRef(input);
  useEffect(() => {
    latest.current = input;
  });
  const swipe = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const swiped = useRef(false);

  const scrollAt = (
    image: HTMLImageElement,
    at: { clientX: number; clientY: number },
    by: [number, number],
  ) => {
    const rect = image.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const { x, y } = screenshotPoint({ x: at.clientX - rect.left, y: at.clientY - rect.top }, rect, image);
    const { x: dx, y: dy } = screenshotPoint({ x: by[0], y: by[1] }, rect, image);
    if (dx || dy) latest.current?.onScroll({ x, y, dx, dy });
  };

  const on = input !== null;
  useEffect(() => {
    const image = picture.current;
    if (!image || !active || !on) return;
    const onWheel = (e: WheelEvent) => {
      // With Ctrl it makes the person's own page larger.
      if (e.ctrlKey) return;
      e.preventDefault();
      const unit = WHEEL_UNIT[e.deltaMode] ?? 1;
      scrollAt(image, e, [e.deltaX * unit, e.deltaY * unit]);
    };
    // Not through React, whose wheel listener cannot keep the page around it still.
    image.addEventListener('wheel', onWheel, { passive: false });
    return () => image.removeEventListener('wheel', onWheel);
  }, [picture, active, on]);

  if (!input) return { active: false, props: {} };
  return {
    active,
    props: {
      tabIndex: 0,
      onFocus: () => setActive(true),
      onBlur: () => setActive(false),
      onKeyDown: (e: KeyboardEvent<HTMLImageElement>) => {
        const press = pageKey(e, e.getModifierState('AltGraph'));
        if (!press) return;
        // Nor is it one of Emberline's shortcuts.
        e.preventDefault();
        e.stopPropagation();
        input.onKey(press);
      },
      onPaste: (e: ClipboardEvent<HTMLImageElement>) => {
        const text = e.clipboardData.getData('text/plain');
        if (!text) return;
        e.preventDefault();
        input.onText(text);
      },
      onPointerDown: (e: PointerEvent<HTMLImageElement>) => {
        swiped.current = false;
        swipe.current =
          active && e.pointerType === 'touch' ? { x: e.clientX, y: e.clientY, moved: false } : null;
      },
      onPointerMove: (e: PointerEvent<HTMLImageElement>) => {
        const last = swipe.current;
        if (!last) return;
        const by: [number, number] = [last.x - e.clientX, last.y - e.clientY];
        if (!last.moved && Math.hypot(...by) < SWIPE_PX) return;
        swiped.current = true;
        swipe.current = { x: e.clientX, y: e.clientY, moved: true };
        scrollAt(e.currentTarget, e, by);
      },
      onPointerUp: () => (swipe.current = null),
      onPointerCancel: () => (swipe.current = null),
      onClickCapture: (e: MouseEvent<HTMLImageElement>) => {
        // The end of a swipe is no click on the page.
        if (swiped.current) e.stopPropagation();
        swiped.current = false;
      },
    },
  };
}
