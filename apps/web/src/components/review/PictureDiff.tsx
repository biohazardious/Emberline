import type { PictureChange, PictureSide } from '@emberline/protocol';
import { type ReactNode, useMemo, useState } from 'react';
import { formatBytes } from '../../buildOutputs';
import { isSvgDrawing, svgPreviewDocument } from '../../filePreview';
import { t } from '../../i18n';
import { PreviewFrame } from '../codeExplorer/FilePreview';
import './picture-diff.css';

/** A drawing is text, so its lines can be compared as well. */
export const isDrawing = (path: string): boolean => /\.svg$/i.test(path);

function Side({ label, note, children }: { label: string; note?: string; children: ReactNode }) {
  return (
    <figure className="picture-side">
      <figcaption>
        <strong>{label}</strong> {note && <span className="muted">{note}</span>}
      </figcaption>
      <div className="picture-paper">{children}</div>
    </figure>
  );
}

function Picture({
  label,
  path,
  side,
  none,
}: {
  label: string;
  path: string;
  side: PictureSide | null;
  none: string;
}) {
  const [size, setSize] = useState<string>();
  const [broken, setBroken] = useState(false);
  if (!side)
    return (
      <Side label={label}>
        <p className="muted">{none}</p>
      </Side>
    );
  return (
    <Side label={label} note={[size, formatBytes(side.sizeBytes)].filter(Boolean).join(', ')}>
      {side.url === null ? (
        <p className="muted">{t('This picture is too large to show here.')}</p>
      ) : broken ? (
        <p className="muted">{t('The browser cannot show this picture.')}</p>
      ) : (
        <img
          src={side.url}
          alt={`${label}: ${path}`}
          onLoad={(e) => setSize(`${e.currentTarget.naturalWidth} × ${e.currentTarget.naturalHeight}`)}
          onError={() => setBroken(true)}
        />
      )}
    </Side>
  );
}

/** A changed picture, before and after: beside each other, or below on a narrow screen. */
export function PictureDiff({ path, picture }: { path: string; picture: PictureChange }) {
  const { before, after } = picture;
  return (
    <div className="picture-diff">
      <Picture
        key={`before:${before?.url}`}
        label={t('Before')}
        path={path}
        side={before}
        none={t('There was no picture here.')}
      />
      <Picture
        key={`after:${after?.url}`}
        label={t('After')}
        path={path}
        side={after}
        none={t('The picture was deleted.')}
      />
    </div>
  );
}

function Drawing({
  label,
  path,
  source,
  none,
}: {
  label: string;
  path: string;
  source: string;
  none: string;
}) {
  const page = useMemo(() => (isSvgDrawing(source) ? svgPreviewDocument(source) : null), [source]);
  return (
    <Side label={label}>
      {page !== null ? (
        <PreviewFrame page={page} path={`${label}: ${path}`} />
      ) : (
        <p className="muted">
          {source.trim() ? t('This file is not a drawing the browser can show.') : none}
        </p>
      )}
    </Side>
  );
}

/** The same for a drawing, from the text of both sides. */
export function DrawingDiff({
  path,
  original,
  modified,
}: {
  path: string;
  original: string;
  modified: string;
}) {
  return (
    <div className="picture-diff">
      <Drawing label={t('Before')} path={path} source={original} none={t('There was no picture here.')} />
      <Drawing label={t('After')} path={path} source={modified} none={t('The picture was deleted.')} />
    </div>
  );
}

/** Switches a drawing between its picture and its lines. */
export function DrawingSwitch({ lines, onChange }: { lines: boolean; onChange: (lines: boolean) => void }) {
  return (
    <button type="button" className="btn btn-sm btn-ghost" onClick={() => onChange(!lines)}>
      {lines ? t('Show the picture') : t('Show the lines')}
    </button>
  );
}
