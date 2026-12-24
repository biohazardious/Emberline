import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from 'react';
import { t } from '../../i18n';
import { readStorage, writeStorage } from '../sidebar/shellHelpers';
import './column-resizer.css';

/** What the other side of the line keeps, however far it is dragged. */
const REST_PX = 440;
const STEP_PX = 16;

export const clampWidth = (width: number, min: number, room: number): number =>
  Math.round(Math.max(min, Math.min(width, room - REST_PX)));

/**
 * The line between two columns, to drag, or to move with the arrow keys. It sets `--column` on the grid
 * it is in, which takes its column's width from that, and remembers the width in this browser. A
 * double-click goes back to the first width.
 */
export function ColumnResizer({
  id,
  label,
  initial,
  min = 210,
  side = 'left',
}: {
  /** Names the width in the browser's storage. */
  id: string;
  label: string;
  initial: number;
  min?: number;
  /** Which side the column with the width is on. */
  side?: 'left' | 'right';
}) {
  const key = `emberline.column.${id}`;
  const line = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(() => {
    const saved = Number(readStorage(key));
    return saved >= min ? saved : initial;
  });
  const drag = useRef<{ x: number; width: number } | undefined>(undefined);
  const grid = () => line.current?.parentElement;

  useEffect(() => {
    grid()?.style.setProperty('--column', `${width}px`);
  }, [width]);

  const change = (next: number, save = true) => {
    const clamped = clampWidth(next, min, grid()?.clientWidth || Infinity);
    setWidth(clamped);
    if (save) writeStorage(key, String(clamped));
  };
  const reset = () => {
    setWidth(initial);
    writeStorage(key, null);
  };
  const toward = side === 'left' ? 1 : -1;

  const end = (e: PointerEvent) => {
    if (!drag.current) return;
    drag.current = undefined;
    e.currentTarget.releasePointerCapture?.(e.pointerId);
    writeStorage(key, String(width));
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const by = { ArrowLeft: -STEP_PX, ArrowRight: STEP_PX }[e.key];
    if (by !== undefined) change(width + by * toward);
    else if (e.key === 'Home') change(min);
    else if (e.key === 'Enter') reset();
    else return;
    e.preventDefault();
  };

  return (
    <div
      ref={line}
      className="column-resizer"
      data-side={side}
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={width}
      aria-valuemin={min}
      aria-valuetext={t('{width} pixels', { width })}
      title={t('Drag to resize, double-click to reset')}
      tabIndex={0}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.focus();
        e.currentTarget.setPointerCapture?.(e.pointerId);
        // What is seen, not what is saved: a narrow window shows less than that.
        const from = clampWidth(width, min, grid()?.clientWidth || Infinity);
        drag.current = { x: e.clientX, width: from };
      }}
      onPointerMove={(e) => {
        if (drag.current) change(drag.current.width + (e.clientX - drag.current.x) * toward, false);
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onDoubleClick={reset}
      onKeyDown={onKeyDown}
    />
  );
}
