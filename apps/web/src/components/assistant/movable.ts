import { type KeyboardEvent, type PointerEvent, useLayoutEffect, useRef, useState } from 'react';
import { readStorage, writeStorage } from '../sidebar/shellHelpers';

type Edge = 'left' | 'right' | 'top' | 'bottom';
/** Where the button stands: on an edge of the page, this far along it (0 to 1). */
export interface Spot {
  edge: Edge;
  at: number;
}
export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const KEY = 'emberline.assistant.spot';
const SIZE = 52;
const GAP = 16;
/** A press that moves less than this is a click. */
const SLOP = 6;
const KEYS: Record<string, Edge> = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'top',
  ArrowDown: 'bottom',
};

const clamp = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(Math.max(min, max), value));

/** The button's top left corner in the room it may use. */
export function placeOf({ edge, at }: Spot, room: Box): { x: number; y: number } {
  const x = room.left + at * Math.max(0, room.right - room.left - SIZE);
  const y = room.top + at * Math.max(0, room.bottom - room.top - SIZE);
  if (edge === 'left') return { x: room.left, y };
  if (edge === 'right') return { x: Math.max(room.left, room.right - SIZE), y };
  return edge === 'top' ? { x, y: room.top } : { x, y: Math.max(room.top, room.bottom - SIZE) };
}

/** The spot on the edge nearest to where the button was let go. */
export function snap(x: number, y: number, room: Box): Spot {
  const far: [Edge, number][] = [
    ['right', room.right - SIZE - x],
    ['left', x - room.left],
    ['bottom', room.bottom - SIZE - y],
    ['top', y - room.top],
  ];
  const [edge] = far.reduce((a, b) => (b[1] < a[1] ? b : a));
  const along =
    edge === 'left' || edge === 'right'
      ? (y - room.top) / Math.max(1, room.bottom - room.top - SIZE)
      : (x - room.left) / Math.max(1, room.right - room.left - SIZE);
  return { edge, at: clamp(along, 0, 1) };
}

export interface Size {
  width: number;
  height: number;
}
/** The chat's size until a person drags it, and the smallest one that still works. */
export const FIRST_SIZE: Size = { width: 430, height: 640 };
export const MIN_SIZE: Size = { width: 340, height: 360 };

/**
 * The chat's place beside the button, inside the window. `grow` tells where it has room to get larger:
 * away from the button, which stays where it is and uncovered.
 */
export function panelBeside(button: { x: number; y: number }, win: Size, size: Size = FIRST_SIZE) {
  const whole = { width: win.width - 2 * GAP, height: win.height - 2 * GAP };
  const fit = (side: keyof Size, room: number) =>
    clamp(size[side], Math.min(MIN_SIZE[side], whole[side]), Math.min(room, whole[side]));
  const toLeft = button.x + SIZE / 2 > win.width / 2;
  const above = button.y - 12 - GAP;
  const below = win.height - (button.y + SIZE + 12) - GAP;
  // Over or under the button, unless that leaves much of the window's height unused.
  const stacked = Math.max(above, below) >= Math.max(480, 0.7 * whole.height);

  const edge = stacked ? 0 : SIZE + 12;
  const anchor = toLeft ? button.x + SIZE - edge : button.x + edge;
  const width = fit('width', toLeft ? anchor - GAP : win.width - GAP - anchor);
  const left = clamp(toLeft ? anchor - width : anchor, GAP, win.width - width - GAP);

  const first = Math.min(FIRST_SIZE.height, whole.height);
  const middle = button.y + SIZE / 2;
  const beside = clamp(middle - first / 2, GAP, win.height - first - GAP);
  const up = stacked ? above >= below : middle > win.height / 2;
  const base = stacked ? (up ? button.y - 12 : button.y + SIZE + 12) : up ? beside + first : beside;
  const height = fit('height', up ? base - GAP : win.height - GAP - base);
  const top = clamp(up ? base - height : base, GAP, win.height - height - GAP);
  return { left, top, width, height, grow: { x: toLeft ? 'left' : 'right', y: up ? 'up' : 'down' } } as const;
}

function stored(): Spot | null {
  try {
    const spot = JSON.parse(readStorage(KEY) ?? 'null') as Spot | null;
    return spot && Object.values(KEYS).includes(spot.edge) && spot.at >= 0 && spot.at <= 1 ? spot : null;
  } catch {
    return null;
  }
}

/** The page without its sidebar, tabs and title, so the button covers none of them. */
function roomOnPage(narrow: boolean): Box {
  const stage = document.querySelector('.workbench-stage')?.getBoundingClientRect();
  const box = stage?.width ? stage : { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
  const gap = narrow ? 10 : GAP;
  return {
    left: box.left + gap,
    top: box.top + (narrow ? 100 : 76),
    right: box.right - gap,
    bottom: box.bottom - gap,
  };
}

/**
 * Lets a person drag the button; it goes to the nearest edge when they let go, and stays there in
 * this browser. Until then `place` is null and the button stands in its corner. With the keyboard,
 * an arrow key sends it to that edge.
 */
export function useMovable(active: boolean, narrow: boolean) {
  const [spot, setSpot] = useState(stored);
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null);
  const [room, setRoom] = useState<Box | null>(null);
  const press = useRef<{ id: number; dx: number; dy: number; x: number; y: number } | null>(null);
  const dragged = useRef(false);

  useLayoutEffect(() => {
    if (!active) return;
    const measure = () => setRoom(roomOnPage(narrow));
    measure();
    window.addEventListener('resize', measure);
    // The sidebar can be folded, and a phone's bars come and go.
    const stage = document.querySelector('.workbench-stage');
    const observer = stage && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    if (stage) observer?.observe(stage);
    return () => {
      window.removeEventListener('resize', measure);
      observer?.disconnect();
    };
  }, [active, narrow]);

  const settle = (next: Spot) => {
    setSpot(next);
    writeStorage(KEY, JSON.stringify(next));
  };
  const at = (e: PointerEvent) => {
    const { dx, dy } = press.current!;
    const r = roomOnPage(narrow);
    return {
      room: r,
      x: clamp(e.clientX - dx, r.left, r.right - SIZE),
      y: clamp(e.clientY - dy, r.top, r.bottom - SIZE),
    };
  };
  const end = () => {
    press.current = null;
    setDrag(null);
  };

  const place = !active ? null : (drag ?? (spot && room ? placeOf(spot, room) : null));
  return {
    place,
    dragging: drag !== null,
    /** Whether the click that follows ends a drag. */
    wasDragged: () => {
      const was = dragged.current;
      dragged.current = false;
      return was;
    },
    handlers: !active
      ? {}
      : {
          onPointerDown: (e: PointerEvent<HTMLElement>) => {
            dragged.current = false;
            if (e.button !== 0) return;
            // A quick pull leaves the button before it hears of the first move.
            e.currentTarget.setPointerCapture(e.pointerId);
            const rect = e.currentTarget.getBoundingClientRect();
            press.current = {
              id: e.pointerId,
              dx: e.clientX - rect.left,
              dy: e.clientY - rect.top,
              x: e.clientX,
              y: e.clientY,
            };
          },
          onPointerMove: (e: PointerEvent<HTMLElement>) => {
            const from = press.current;
            if (!from || from.id !== e.pointerId) return;
            if (!dragged.current && Math.hypot(e.clientX - from.x, e.clientY - from.y) < SLOP) return;
            dragged.current = true;
            const { x, y } = at(e);
            setDrag({ x, y });
          },
          onPointerUp: (e: PointerEvent<HTMLElement>) => {
            if (press.current?.id !== e.pointerId) return;
            if (dragged.current) {
              const { x, y, room: r } = at(e);
              settle(snap(x, y, r));
            }
            end();
          },
          onPointerCancel: end,
          onKeyDown: (e: KeyboardEvent) => {
            const edge = KEYS[e.key];
            if (!edge || e.ctrlKey || e.metaKey || e.altKey) return;
            e.preventDefault();
            settle({ edge, at: spot?.at ?? 1 });
          },
        },
  };
}
