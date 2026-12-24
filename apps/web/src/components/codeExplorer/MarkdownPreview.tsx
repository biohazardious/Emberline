import { useCallback, useRef } from 'react';
import { headingSlug, localPath } from '../../filePreview';
import { t } from '../../i18n';
import { Markdown, OpenLocalAddress } from '../Markdown';

/** The settings block some files start with (`---` … `---`), and the text below it. */
const FRONT_MATTER = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

/**
 * A Markdown file of the workspace, rendered. Any repository or agent may have written it, so it goes
 * through {@link Markdown}, which never parses it as HTML and loads nothing it points to. A link to
 * another file of the workspace opens that file here.
 */
export function MarkdownPreview({
  path,
  content,
  onOpenFile,
}: {
  path: string;
  content: string;
  /** Without it a link to another file leads nowhere. */
  onOpenFile?: (path: string) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const open = useCallback(
    (address: string) => {
      if (address.startsWith('#')) {
        const wanted = headingSlug(address);
        for (const heading of root.current?.querySelectorAll('h3, h4, h5, h6') ?? [])
          if (headingSlug(heading.textContent ?? '') === wanted) {
            heading.scrollIntoView({ block: 'start' });
            return;
          }
        return;
      }
      const file = localPath(address, path);
      if (file) onOpenFile?.(file);
    },
    [path, onOpenFile],
  );
  const front = FRONT_MATTER.exec(content);
  const text = front ? content.slice(front[0].length) : content;
  return (
    <div ref={root} className="code-stage-preview" tabIndex={0} role="region" aria-label={t('Preview')}>
      {front && (
        <div className="markdown">
          <pre tabIndex={0}>
            <code>{front[1]}</code>
          </pre>
        </div>
      )}
      <OpenLocalAddress.Provider value={open}>
        <Markdown text={text} />
      </OpenLocalAddress.Provider>
    </div>
  );
}
