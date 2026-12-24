import { type AssistantFile, formatMaterialSize } from '@emberline/protocol';
import { FileText } from 'lucide-react';
import { t } from '../../i18n';

/** Files of a message, each to download; pictures show their small copy. */
export function FileChips({ files }: { files: readonly AssistantFile[] }) {
  if (files.length === 0) return null;
  return (
    <ul className="assistant-files" aria-label={t('Attached files')}>
      {files.map((file) => {
        // Its id names the message and its place there.
        const url = `/api/assistant/messages/${file.id.replace('-', '/files/')}`;
        return (
          <li key={file.id}>
            <a href={url} download={file.name} title={file.name}>
              {file.picture ? (
                <img src={`${url}?view`} alt="" loading="lazy" />
              ) : (
                <FileText className="icon" aria-hidden />
              )}
              <span className="assistant-file-name">{file.name}</span>
              <span className="muted small">{formatMaterialSize(file.sizeBytes)}</span>
            </a>
          </li>
        );
      })}
    </ul>
  );
}
