import type { AssistantFile } from '@emberline/protocol';
import { FileText, FileX } from 'lucide-react';
import { lazy, type ReactNode, Suspense, useState } from 'react';
import { formatBytes } from '../../buildOutputs';
import { t } from '../../i18n';
import type { ViewedFile } from './FileViewer';
import { opensIn } from './viewable';

const FileViewer = lazy(() => import('./FileViewer'));

/** The file a person opened, and what shows it. */
export function useFileViewer() {
  const [file, setFile] = useState<ViewedFile | null>(null);
  return {
    open: setFile,
    viewer: file && (
      <Suspense fallback={null}>
        <FileViewer file={file} onClose={() => setFile(null)} />
      </Suspense>
    ),
  };
}

/** The original of a message's file: its id names the message and its place there. */
export const fileUrl = (id: string): string => `/api/assistant/messages/${id.replace('-', '/files/')}`;

export async function fetchFile(url: string): Promise<Blob> {
  const answer = await fetch(url);
  if (!answer.ok) throw new Error(t('This file does not exist any more.'));
  return answer.blob();
}

/** What a person presses to see a file: one that can be shown opens over the page or in a tab, any other is downloaded. */
export function FileLink({
  file,
  open,
  children,
}: {
  file: Pick<ViewedFile, 'name' | 'mimeType' | 'small'> & { url: string };
  open: (file: ViewedFile) => void;
  children: ReactNode;
}) {
  const { name, url } = file;
  const way = opensIn(file);
  if (way === 'here')
    return (
      <button
        type="button"
        title={t('Open {name}', { name })}
        onClick={() => open({ ...file, load: () => fetchFile(url) })}
      >
        {children}
      </button>
    );
  return way === 'tab' ? (
    <a href={`${url}?inline`} target="_blank" rel="noopener noreferrer" title={t('Open {name}', { name })}>
      {children}
    </a>
  ) : (
    <a href={url} download={name} title={t('Download {name}', { name })}>
      {children}
    </a>
  );
}

/** Files of a message; pictures show their small copy. */
export function FileChips({ files }: { files: readonly AssistantFile[] }) {
  const { open, viewer } = useFileViewer();
  if (files.length === 0) return null;
  return (
    <>
      <ul className="assistant-files" aria-label={t('Attached files')}>
        {files.map(({ id, name, mimeType, sizeBytes, picture, gone }) => {
          const url = fileUrl(id);
          const small = picture ? `${url}?view` : undefined;
          return (
            <li key={id}>
              {gone ? (
                <span className="assistant-file-gone muted">
                  <FileX className="icon" aria-hidden />
                  <span className="assistant-file-name">{name}</span>
                  <span className="small">{t('Deleted')}</span>
                </span>
              ) : (
                <FileLink file={{ name, mimeType, small, url }} open={open}>
                  {small ? (
                    <img src={small} alt="" loading="lazy" />
                  ) : (
                    <FileText className="icon" aria-hidden />
                  )}
                  <span className="assistant-file-name">{name}</span>
                  <span className="muted small">{formatBytes(sizeBytes)}</span>
                </FileLink>
              )}
            </li>
          );
        })}
      </ul>
      {viewer}
    </>
  );
}
