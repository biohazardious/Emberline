import { t } from '../../i18n';
import { Markdown } from '../Markdown';

/** The settings block some files start with (`---` … `---`), and the text below it. */
const FRONT_MATTER = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

/**
 * A Markdown file of the workspace, rendered. Any repository or agent may have written it, so it goes
 * through {@link Markdown}, which never parses it as HTML and loads nothing it points to.
 */
export function MarkdownPreview({ content }: { content: string }) {
  const front = FRONT_MATTER.exec(content);
  const text = front ? content.slice(front[0].length) : content;
  return (
    <div className="code-stage-preview" tabIndex={0} role="region" aria-label={t('Preview')}>
      {front && (
        <div className="markdown">
          <pre tabIndex={0}>
            <code>{front[1]}</code>
          </pre>
        </div>
      )}
      {content.trim() ? <Markdown text={text} /> : <p className="muted">{t('This file is empty.')}</p>}
    </div>
  );
}
