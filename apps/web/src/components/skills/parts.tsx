/** What the lists of instruction files and of skills have in common. */
import { type ComponentProps, type RefObject, useState } from 'react';
import { t } from '../../i18n';
import { MarkdownPreview } from '../codeExplorer/MarkdownPreview';
import { formatTokensCompact } from '../quota/QuotaUsageDetails';
import { Modal } from '../ui/Modal';

export const tokensText = (n: number): string => t('~{n} tokens', { n: formatTokensCompact(n) });

/** A question before something of the person's goes. */
export interface Question {
  title: string;
  text: string;
  yes: string;
  run: () => void;
}

export function QuestionDialog({ question, onClose }: { question: Question; onClose: () => void }) {
  return (
    <Modal id="group-guidance-question" title={question.title} onClose={onClose}>
      <p>{question.text}</p>
      <div className="modal-actions">
        <button
          type="button"
          className="btn danger"
          onClick={() => {
            onClose();
            question.run();
          }}
        >
          {question.yes}
        </button>
        <button type="button" className="btn btn-ghost" autoFocus onClick={onClose}>
          {t('Cancel')}
        </button>
      </div>
    </Modal>
  );
}

/** The hidden field behind an upload button. `webkitdirectory` picks a folder. */
export function FilePicker({
  inputRef,
  onPick,
  ...props
}: {
  inputRef: RefObject<HTMLInputElement | null>;
  onPick: (files: File[]) => void;
  webkitdirectory?: string;
} & Pick<ComponentProps<'input'>, 'id' | 'accept' | 'multiple'>) {
  return (
    <input
      ref={inputRef}
      type="file"
      hidden
      onChange={(e) => {
        const picked = [...(e.target.files ?? [])];
        // The same file can be chosen again.
        e.target.value = '';
        if (picked.length > 0) onPick(picked);
      }}
      {...props}
    />
  );
}

/** A Markdown text to read or to change. */
export function TextField({
  path,
  text,
  maxLength,
  startsWithPreview,
  onChange,
}: {
  path: string;
  text: string;
  maxLength: number;
  startsWithPreview: boolean;
  onChange: (text: string) => void;
}) {
  const [preview, setPreview] = useState(startsWithPreview);
  return (
    <>
      <div className="segmented group-file-view" role="group" aria-label={t('View')}>
        <button
          type="button"
          className={preview ? '' : 'active'}
          aria-pressed={!preview}
          onClick={() => setPreview(false)}
        >
          {t('Edit')}
        </button>
        <button
          type="button"
          className={preview ? 'active' : ''}
          aria-pressed={preview}
          onClick={() => setPreview(true)}
        >
          {t('Preview')}
        </button>
      </div>
      {preview ? (
        <div className="group-file-text">
          <MarkdownPreview path={path} content={text} />
        </div>
      ) : (
        <textarea
          id="group-file-text"
          className="input group-file-text"
          aria-label={t('Text')}
          maxLength={maxLength}
          value={text}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </>
  );
}
