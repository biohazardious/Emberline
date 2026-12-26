import type { BrowserKeyPress, BrowserPickedElement, BrowserViewportSnapshot } from '@emberline/protocol';
import type { FormEvent, MouseEvent } from 'react';
import { shownPointer } from '../../containerPreview';
import { Disclosure } from '../ui/Disclosure';
import { BrowserKeyboard } from './BrowserKeyboard';
import type { BrowserDeviceSize } from './LiveBrowserToolbar';
import { t } from '../../i18n';

export interface LiveBrowserViewportProps {
  snap: BrowserViewportSnapshot | null;
  /** The part of the picture that is outlined as selected. */
  selected: BrowserPickedElement['box'] | null;
  loading: boolean;
  acting: boolean;
  deviceSize: BrowserDeviceSize;
  clickMarker: { xPct: number; yPct: number; id: number } | null;
  typeInput: string;
  onTypeInputChange: (next: string) => void;
  onCanvasClick: (e: MouseEvent<HTMLImageElement>) => void;
  onTypeSubmit: (e: FormEvent, submitKey: boolean) => void;
  onPressKey: (press: BrowserKeyPress) => void;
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
  onTypeSubmit,
  onPressKey,
}: LiveBrowserViewportProps) {
  const frameSizeClass =
    deviceSize === 'tablet'
      ? ' live-browser-frame-tablet'
      : deviceSize === 'mobile'
        ? ' live-browser-frame-mobile'
        : '';

  const pointer = selected ? null : shownPointer(snap);
  const pct = (part: number) => `${part * 100}%`;

  return (
    <div className="live-browser-stage-col">
      <div className="live-browser-canvas-wrap">
        {snap?.imageDataUrl ? (
          <div className={`live-browser-frame${frameSizeClass}`}>
            <img
              src={snap.imageDataUrl}
              alt={t('Shared live browser viewport')}
              className="live-browser-canvas-img"
              onClick={onCanvasClick}
            />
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
