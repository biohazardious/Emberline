import type {
  BrowserDevice,
  BrowserKeyPress,
  BrowserPickedElement,
  BrowserViewportSnapshot,
} from '@emberline/protocol';
import { type FormEvent, type KeyboardEvent, type MouseEvent, type ReactNode, useRef, useState } from 'react';
import { shownPointer } from '../../containerPreview';
import { Disclosure } from '../ui/Disclosure';
import { BrowserKeyboard } from './BrowserKeyboard';
import { type PageScroll, usePageInput } from './usePageInput';
import { t } from '../../i18n';

export interface LiveBrowserViewportProps {
  snap: BrowserViewportSnapshot | null;
  /** The part of the picture that is outlined as selected. */
  selected: BrowserPickedElement['box'] | null;
  loading: boolean;
  acting: boolean;
  deviceSize: BrowserDevice;
  clickMarker: { xPct: number; yPct: number; id: number } | null;
  typeInput: string;
  onTypeInputChange: (next: string) => void;
  onCanvasClick: (e: MouseEvent<HTMLImageElement>) => void;
  /** While an element is chosen: a place of the picture, from the keyboard, as parts of its size. */
  onPick?: ((picture: HTMLImageElement, x: number, y: number) => void) | undefined;
  onTypeSubmit: (e: FormEvent, submitKey: boolean) => void;
  onPressKey: (press: BrowserKeyPress) => void;
  /** Text pasted on the picture. */
  onPasteText: (text: string) => void;
  onScroll: (scroll: PageScroll) => void;
  /** Over the picture: why it stands still. */
  notice: ReactNode;
}

/** As large as the browser's pictures (1280x720), so that the first one moves nothing. */
const BLANK_PICTURE =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='1280' height='720'/%3E";

export function LiveBrowserViewport({
  snap,
  selected,
  loading,
  acting,
  deviceSize,
  clickMarker,
  typeInput,
  onTypeInputChange,
  onCanvasClick,
  onPick,
  onTypeSubmit,
  onPressKey,
  onPasteText,
  onScroll,
  notice,
}: LiveBrowserViewportProps) {
  const frameSizeClass =
    deviceSize === 'tablet'
      ? ' live-browser-frame-tablet'
      : deviceSize === 'mobile'
        ? ' live-browser-frame-mobile'
        : '';

  // The mark that the arrow keys move over the picture, in hundredths of it; shown once they are used.
  const [mark, setMark] = useState({ x: 50, y: 50 });
  const [marking, setMarking] = useState(false);
  const onPickKey = (e: KeyboardEvent<HTMLImageElement>) => {
    const step = e.shiftKey ? 10 : 2;
    const by = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[
      e.key
    ];
    if (by) {
      const within = (n: number) => Math.min(99, Math.max(1, n));
      setMark((m) => ({ x: within(m.x + by[0]!), y: within(m.y + by[1]!) }));
    } else if (e.key === 'Enter' || e.key === ' ') onPick?.(e.currentTarget, mark.x / 100, mark.y / 100);
    else return;
    setMarking(true);
    e.preventDefault();
  };

  const picture = useRef<HTMLImageElement>(null);
  const page = usePageInput(picture, onPick ? null : { onScroll, onKey: onPressKey, onText: onPasteText });

  const pointer = selected ? null : shownPointer(snap);
  const pct = (part: number) => `${part * 100}%`;

  return (
    <div className="live-browser-stage-col">
      <div className="live-browser-canvas-wrap">
        {notice}
        {snap?.imageDataUrl ? (
          <div className={`live-browser-frame${frameSizeClass}`}>
            <img
              ref={picture}
              src={snap.imageDataUrl}
              alt={t('Shared live browser viewport')}
              className="live-browser-canvas-img"
              onClick={onCanvasClick}
              draggable={false}
              {...page.props}
              {...(onPick && {
                tabIndex: 0,
                role: 'application',
                'aria-label': t('Page. Move the mark with the arrow keys, select with Enter.'),
                onKeyDown: onPickKey,
                onFocus: () => setMarking(true),
                onBlur: () => setMarking(false),
              })}
            />
            {onPick && marking && (
              <span
                className="live-browser-mark"
                style={{ left: pct(mark.x / 100), top: pct(mark.y / 100) }}
              />
            )}
            {pointer && (
              <span className="live-browser-pointer" style={{ left: pointer.left, top: pointer.top }}>
                <span className="live-browser-click-marker" />
                <span className="live-browser-pointer-label">{pointer.text}</span>
              </span>
            )}
            {selected && (
              <span
                className="live-browser-selected"
                style={{
                  left: pct(selected.x),
                  top: pct(selected.y),
                  width: pct(selected.width),
                  height: pct(selected.height),
                }}
              />
            )}
            {clickMarker && !pointer && (
              <span
                key={clickMarker.id}
                className="live-browser-click-marker"
                style={{
                  left: `${clickMarker.xPct}%`,
                  top: `${clickMarker.yPct}%`,
                }}
              />
            )}
          </div>
        ) : (
          <div className={`live-browser-frame live-browser-frame-empty${frameSizeClass}`}>
            <img src={BLANK_PICTURE} alt="" className="live-browser-canvas-img" />
            <div className="muted small live-browser-empty">
              {loading
                ? t('Connecting to runner browser…')
                : (snap?.message ?? t('No browser frame available yet.'))}
            </div>
          </div>
        )}
      </div>

      <div className="live-browser-controls-bar">
        {snap?.imageDataUrl && !onPick && (
          <p className="muted small live-browser-input-note">
            {page.active
              ? t('What you type and scroll goes to the page. Tab leaves it.')
              : t('Click the page to type and scroll in it.')}
          </p>
        )}
        <Disclosure label={t('Send keys')}>
          <div className="live-browser-controls-body">
            <form onSubmit={(e) => onTypeSubmit(e, true)} className="browser-type-form">
              <input
                type="text"
                className="input browser-type-input"
                value={typeInput}
                onChange={(e) => onTypeInputChange(e.target.value)}
                aria-label={t('Text to type into browser')}
                placeholder={t('Type text into focused element…')}
              />
              <button
                type="button"
                className="btn btn-sm"
                disabled={acting || !typeInput}
                onClick={(e) => onTypeSubmit(e as unknown as FormEvent, false)}
              >
                {t('Send text')}
              </button>
              <button type="submit" className="btn btn-sm" disabled={acting || !typeInput}>
                {t('Send with Enter')}
              </button>
            </form>

            <BrowserKeyboard onPress={onPressKey} />
          </div>
        </Disclosure>
      </div>
    </div>
  );
}
