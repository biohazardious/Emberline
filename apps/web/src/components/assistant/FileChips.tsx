import { type AssistantFile, formatMaterialSize } from '@emberline/protocol';
import { FileText } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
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

async function fetchFile(url: string): Promise<Blob> {
  const answer = await fetch(url);
  if (!answer.ok) throw new Error(t('This file does not exist any more.'));
  return answer.blob();
}

/** Files of a message; pictures show their small copy. One that can be shown opens, the others are downloaded. */
export function FileChips({ files }: { files: readonly AssistantFile[] }) {
  const { open, viewer } = useFileViewer();
  if (files.length === 0) return null;
  return (
    <>
      <ul className="assistant-files" aria-label={t('Attached files')}>
        {files.map((file) => {
          // Its id names the message and its place there.
          const url = `/api/assistant/messages/${file.id.replace('-', '/files/')}`;
          const small = file.picture ? `${url}?view` : undefined;
          const way = opensIn(file);
          const chip = (
            <>
              {small ? <img src={small} alt="" loading="lazy" /> : <FileText className="icon" aria-hidden />}
              <span className="assistant-file-name">{file.name}</span>
              <span className="muted small">{formatMaterialSize(file.sizeBytes)}</span>
            </>
          );
          return (
            <li key={file.id}>
              {way === 'here' ? (
                <button
                  type="button"
                  title={t('Open {name}', { name: file.name })}
                  onClick={() => open({ ...file, small, url, load: () => fetchFile(url) })}
                >
                  {chip}
                </button>
              ) : way === 'tab' ? (
                <a
                  href={`${url}?inline`}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={t('Open {name}', { name: file.name })}
                >
                  {chip}
                </a>
              ) : (
                <a href={url} download={file.name} title={t('Download {name}', { name: file.name })}>
                  {chip}
                </a>
              )}
            </li>
          );
        })}
      </ul>
      {viewer}
    </>
  );
}
