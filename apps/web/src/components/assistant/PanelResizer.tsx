import { type KeyboardEvent, type PointerEvent, useRef, useState } from 'react';
import { t } from '../../i18n';
import { readStorage, writeStorage } from '../sidebar/shellHelpers';
import { FIRST_SIZE, MIN_SIZE, type Size } from './movable';

const KEY = 'emberline.assistant.size';
const STEP_PX = 24;
/** What stays free around the chat, however far it is dragged. */
const MARGIN_PX = 16;

const inWindow = ({ width, height }: Size): Size => ({
  width: Math.round(Math.max(MIN_SIZE.width, Math.min(width, innerWidth - 2 * MARGIN_PX))),
  height: Math.round(Math.max(MIN_SIZE.height, Math.min(height, innerHeight - 2 * MARGIN_PX))),
});

function stored(): Size {
  try {
    const size = JSON.parse(readStorage(KEY) ?? 'null') as Size | null;
    return size && size.width >= MIN_SIZE.width && size.height >= MIN_SIZE.height ? size : FIRST_SIZE;
  } catch {
    return FIRST_SIZE;
  }
}

/** The size a person gave the chat in this browser. A smaller window shows less of it, and keeps it. */
export function usePanelSize() {
  const [size, setSize] = useState(stored);
  return {
    size,
    resize: setSize,
    save: (next: Size | null) => {
      setSize(next ?? FIRST_SIZE);
      writeStorage(KEY, next && JSON.stringify(next));
    },
  };
}

/**
 * The two sides of the chat that face away from its button, and their corner, to drag, or to move with
 * the arrow keys. A double-click goes back to the first size.
 */
export function PanelResizer({
  grow,
  size,
  resize,
  save,
}: { grow: { x: 'left' | 'right'; y: 'up' | 'down' } } & ReturnType<typeof usePanelSize>) {
  const drag = useRef<{ x: number; y: number; from: Size; next: Size } | null>(null);
  const toward = { width: grow.x === 'left' ? -1 : 1, height: grow.y === 'up' ? -1 : 1 };
  // What is seen, not what is saved: a small window shows less than that.
  const seen = (e: { currentTarget: Element }): Size =>
    e.currentTarget.closest('.assistant-panel')!.getBoundingClientRect();

  const end = () => {
    if (drag.current && drag.current.next !== drag.current.from) save(drag.current.next);
    drag.current = null;
  };
  const handle = (sides: readonly (keyof Size)[]) => ({
    title: t('Drag to resize, double-click to reset'),
    onPointerDown: (e: PointerEvent) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.currentTarget.setPointerCapture?.(e.pointerId);
      const { width, height } = seen(e);
      const from = { width, height };
      drag.current = { x: e.clientX, y: e.clientY, from, next: from };
    },
    onPointerMove: (e: PointerEvent) => {
      const at = drag.current;
      if (!at) return;
      const pulled = inWindow({
        width: at.from.width + (e.clientX - at.x) * toward.width,
        height: at.from.height + (e.clientY - at.y) * toward.height,
      });
      at.next = { ...size, ...Object.fromEntries(sides.map((side) => [side, pulled[side]])) };
      resize(at.next);
    },
    onPointerUp: end,
    onPointerCancel: end,
    onDoubleClick: () => save(null),
  });
  const side = (name: keyof Size, label: string) => (
    <div
      className="assistant-resizer"
      data-side={name === 'width' ? grow.x : grow.y}
      role="separator"
      aria-orientation={name === 'width' ? 'vertical' : 'horizontal'}
      aria-label={label}
      aria-valuenow={size[name]}
      aria-valuemin={MIN_SIZE[name]}
      aria-valuetext={t('{width} pixels', { width: size[name] })}
      tabIndex={0}
      onKeyDown={(e: KeyboardEvent) => {
        const keys: Record<string, number> =
          name === 'width' ? { ArrowLeft: -1, ArrowRight: 1 } : { ArrowUp: -1, ArrowDown: 1 };
        const by = keys[e.key];
        if (by !== undefined)
          save({
            ...size,
            [name]: inWindow({ ...size, [name]: seen(e)[name] + by * toward[name] * STEP_PX })[name],
          });
        else if (e.key === 'Enter') save(null);
        else return;
        e.preventDefault();
      }}
      {...handle([name])}
    />
  );
  return (
    <>
      {side('width', t('Width of the chat'))}
      {side('height', t('Height of the chat'))}
      <div
        className="assistant-resizer"
        data-corner={`${grow.y}-${grow.x}`}
        aria-hidden
        {...handle(['width', 'height'])}
      />
    </>
  );
}
