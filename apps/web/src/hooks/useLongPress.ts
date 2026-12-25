import { type MouseEvent, type PointerEvent, useEffect, useRef } from 'react';

const LONG_PRESS_MS = 450;
const LONG_PRESS_SLIP_PX = 10;

/**
 * Lifting the finger after a long press may click what is under it by then, such as the bar that has
 * just appeared there. The next press counts again.
 */
function ignoreNextClick(): void {
  const swallow = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
    stop();
  };
  const stop = () => {
    window.removeEventListener('click', swallow, true);
    window.removeEventListener('pointerdown', stop, true);
  };
  window.addEventListener('click', swallow, true);
  window.addEventListener('pointerdown', stop, true);
}

/** For the rows of a list: what a row needs to notice a finger that rests on it. Not while `off`. */
export function useLongPress(off: boolean): (onHold: () => void) => {
  onPointerDown: (e: PointerEvent) => void;
  onPointerMove: (e: PointerEvent) => void;
  onPointerUp: () => void;
  onPointerCancel: () => void;
  onContextMenu: (e: MouseEvent) => void;
} {
  const hold = useRef<{ timer: number; x: number; y: number } | null>(null);
  /** The press under way has rested long enough. */
  const held = useRef(false);
  const end = () => {
    if (hold.current) window.clearTimeout(hold.current.timer);
    hold.current = null;
  };
  useEffect(() => end, []);
  return (onHold) => ({
    onPointerDown: (e) => {
      held.current = false;
      end();
      if (e.pointerType !== 'touch' || off) return;
      const timer = window.setTimeout(() => {
        hold.current = null;
        held.current = true;
        ignoreNextClick();
        onHold();
      }, LONG_PRESS_MS);
      hold.current = { timer, x: e.clientX, y: e.clientY };
    },
    onPointerMove: (e) => {
      const from = hold.current;
      if (from && Math.hypot(e.clientX - from.x, e.clientY - from.y) > LONG_PRESS_SLIP_PX) end();
    },
    onPointerUp: end,
    onPointerCancel: end,
    onContextMenu: (e) => {
      // A phone's own menu for a long press.
      if (hold.current || held.current) e.preventDefault();
    },
  });
}
