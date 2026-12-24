import { Download } from 'lucide-react';
import { useEffect, useState } from 'react';
import { errorMessage } from '../../api';
import { maxPreviewChars, textPreviewKind } from '../../filePreview';
import { t } from '../../i18n';
import '../codeExplorer/code-explorer.css';
import { FilePreview } from '../codeExplorer/FilePreview';
import { ViewLoadingState } from '../ErrorBoundary';
import { Modal } from '../ui/Modal';

export interface ViewedFile {
  name: string;
  mimeType: string;
  load: () => Promise<Blob>;
  /** The small copy of a picture, for a type this browser does not draw. */
  small?: string;
  /** Where to download it; a file that was not sent yet is still the person's own. */
  url?: string;
}

type Shown = { picture: string } | { text: string } | { problem: string };

/** The words of a text file, or null when it is something else. */
function textOf(bytes: ArrayBuffer): string | null {
  const [a, b] = new Uint8Array(bytes);
  let text: string;
  if ((a === 0xff && b === 0xfe) || (a === 0xfe && b === 0xff))
    text = new TextDecoder(a === 0xff ? 'utf-16le' : 'utf-16be').decode(bytes);
  else
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      // What older programs on a Turkish or Western European Windows save.
      text = new TextDecoder('windows-1254').decode(bytes);
    }
  return text.includes('\0') ? null : text;
}

/** One file of the chat over the page. Closing it leads back to the chat. */
export default function FileViewer({ file, onClose }: { file: ViewedFile; onClose: () => void }) {
  const [shown, setShown] = useState<Shown | null>(null);
  const kind = textPreviewKind(file.name);
  useEffect(() => {
    let current = true;
    let made: string | undefined;
    const read = async (): Promise<Shown> => {
      const blob = await file.load();
      // An SVG is drawn from its text, in a frame where it can do nothing.
      if (!kind && file.mimeType.startsWith('image/') && file.mimeType !== 'image/svg+xml') {
        const picture = URL.createObjectURL(new Blob([blob], { type: file.mimeType }));
        if (current) made = picture;
        else URL.revokeObjectURL(picture);
        return { picture };
      }
      const text = textOf(await blob.arrayBuffer());
      return text === null ? { problem: t('This file cannot be shown here.') } : { text };
    };
    void read()
      .catch((error: unknown) => ({ problem: errorMessage(error) }))
      .then((next) => {
        if (current) setShown(next);
      });
    return () => {
      current = false;
      if (made) URL.revokeObjectURL(made);
    };
    // A viewer stays with the file it was opened for: a new list of messages does not load it again.
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <Modal id="file-viewer" title={file.name} wide onClose={onClose}>
      <div className="file-viewer-body">
        {shown === null ? (
          <ViewLoadingState label={t('Loading {path}…', { path: file.name })} />
        ) : 'problem' in shown ? (
          <p className="muted" role="alert">
            {shown.problem}
          </p>
        ) : 'picture' in shown ? (
          <img
            src={shown.picture}
            alt={file.name}
            onError={() =>
              setShown(
                file.small && shown.picture !== file.small
                  ? { picture: file.small }
                  : { problem: t('This file cannot be shown here.') },
              )
            }
          />
        ) : kind ? (
          <FilePreview kind={kind} path={file.name} content={shown.text} />
        ) : shown.text.length > maxPreviewChars('html') ? (
          <p className="muted">{t('This file is too large for a preview.')}</p>
        ) : (
          <pre tabIndex={0}>{shown.text}</pre>
        )}
      </div>
      {file.url && (
        <div className="modal-actions">
          <a className="btn" href={file.url} download={file.name}>
            <Download className="icon" aria-hidden /> {t('Download file')}
          </a>
        </div>
      )}
    </Modal>
  );
}
