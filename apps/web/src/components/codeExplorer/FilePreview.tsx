import { useEffect, useMemo, useState } from 'react';
import { Link } from 'wouter';
import {
  htmlPreviewDocument,
  isSvgDrawing,
  maxPreviewChars,
  type LocalFiles,
  parseTable,
  svgPreviewDocument,
  type TextPreviewKind,
} from '../../filePreview';
import { useWorkspaceFileLoader } from '../../hooks/useWorkspaceFiles';
import { t, tx } from '../../i18n';
import { ViewLoadingState } from '../ErrorBoundary';
import { blobAsDataUrl, getFileDownloadUrl } from './fileTypes';
import { MarkdownPreview } from './MarkdownPreview';

interface FilePreviewProps {
  projectId: string;
  targetId: string;
  path: string;
  content: string;
}

/** What a text file looks like, built from the editor's text, so unsaved edits show too. */
export function FilePreview({
  kind,
  onOpenFile,
  ...file
}: FilePreviewProps & { kind: TextPreviewKind; onOpenFile: (path: string) => void }) {
  const tooLong = file.content.length > maxPreviewChars(kind);
  if (tooLong || !file.content.trim())
    return (
      <div className="code-stage-preview">
        <p className="muted">
          {tooLong ? t('This file is too large for a preview.') : t('This file is empty.')}
        </p>
      </div>
    );
  if (kind === 'markdown')
    return <MarkdownPreview path={file.path} content={file.content} onOpenFile={onOpenFile} />;
  if (kind === 'html') return <HtmlPreview {...file} />;
  if (kind === 'svg') return <SvgPreview {...file} />;
  return <TablePreview {...file} />;
}

/**
 * A page anyone may have written. No allow-* at all: no scripts, forms or new tabs, and an origin that
 * is not Emberline's. Each text gets a frame of its own, because a new document in the same one would
 * add a step to the browser's history.
 */
function PreviewFrame({ page, path }: { page: string; path: string }) {
  return (
    <iframe
      key={page}
      className="code-stage-preview-frame code-stage-preview-paper"
      sandbox=""
      referrerPolicy="no-referrer"
      srcDoc={page}
      title={t('Preview of {path}', { path })}
    />
  );
}

const MAX_PICTURE_BYTES = 5 * 1024 * 1024;

function HtmlPreview({ projectId, targetId, path, content }: FilePreviewProps) {
  const loadFile = useWorkspaceFileLoader(projectId, targetId);
  const [page, setPage] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    const files: LocalFiles = {
      text: async (file) => {
        const read = await loadFile(file);
        if (read.binary) throw new Error('not a text file');
        return read.content;
      },
      picture: async (file) => {
        const answer = await fetch(getFileDownloadUrl(projectId, targetId, file, true));
        const blob = await answer.blob();
        if (!answer.ok || !blob.type.startsWith('image/') || blob.size > MAX_PICTURE_BYTES)
          throw new Error('not a picture to show');
        return blobAsDataUrl(blob);
      },
    };
    void htmlPreviewDocument(content, path, files).then((built) => {
      if (current) setPage(built);
    });
    return () => {
      current = false;
    };
  }, [content, path, projectId, targetId, loadFile]);

  return (
    <>
      <p className="muted small code-stage-preview-note">
        {tx('Scripts and anything from the internet are left out. <link>Preview</link> runs the whole app.', {
          link: <Link href={`/projects/${projectId}/code?view=preview`} />,
        })}
      </p>
      {page === null ? (
        <ViewLoadingState label={t('Loading {path}…', { path })} />
      ) : (
        <PreviewFrame page={page} path={path} />
      )}
    </>
  );
}

function SvgPreview({ path, content }: FilePreviewProps) {
  const page = useMemo(() => (isSvgDrawing(content) ? svgPreviewDocument(content) : null), [content]);
  if (page === null)
    return (
      <div className="code-stage-preview">
        <p className="muted">{t('This file is not a drawing the browser can show.')}</p>
      </div>
    );
  return <PreviewFrame page={page} path={path} />;
}

const MAX_ROWS = 500;
const MAX_COLUMNS = 100;
/** Also bounds what a small file of very wide or very long cells can make the browser draw. */
const MAX_CELLS = 20_000;
const MAX_CELL_CHARS = 2_000;

const shortened = (cell: string) =>
  cell.length > MAX_CELL_CHARS ? `${cell.slice(0, MAX_CELL_CHARS)}…` : cell;

function TablePreview({ path, content }: FilePreviewProps) {
  const table = useMemo(() => {
    const rows = parseTable(content, path);
    const total = rows.length - 1;
    const columns = rows.reduce((most, row) => Math.max(most, row.length), 1);
    const shownColumns = Math.min(columns, MAX_COLUMNS);
    const shown = rows
      .slice(0, 1 + Math.min(MAX_ROWS, Math.floor(MAX_CELLS / shownColumns)))
      .map((row) => row.slice(0, shownColumns).map(shortened));
    return { head: shown[0] ?? [], rows: shown.slice(1), total, columns, shownColumns };
  }, [content, path]);
  return (
    <div className="code-stage-preview" tabIndex={0} role="region" aria-label={t('Preview')}>
      {table.rows.length < table.total && (
        <p className="muted small">
          {t('The first {shown} of {total} rows.', { shown: table.rows.length, total: table.total })}
        </p>
      )}
      {table.shownColumns < table.columns && (
        <p className="muted small">
          {t('The first {shown} of {total} columns.', { shown: table.shownColumns, total: table.columns })}
        </p>
      )}
      <table className="code-stage-table">
        <thead>
          <tr>
            {table.head.map((cell, i) => (
              <th key={i}>{cell}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row, r) => (
            <tr key={r}>
              {row.map((cell, i) => (
                <td key={i}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** A PDF in the browser's own reader, which keeps the file apart from the page around it. */
export function PdfPreview({ projectId, targetId, path }: Omit<FilePreviewProps, 'content'>) {
  return (
    <iframe
      className="code-stage-preview-frame"
      referrerPolicy="no-referrer"
      src={getFileDownloadUrl(projectId, targetId, path, true)}
      title={t('Preview of {path}', { path })}
    />
  );
}
