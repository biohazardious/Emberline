import { createContext, createElement, Fragment, memo, type ReactNode, useContext, useMemo } from 'react';
import { type Block, type Inline, parseMarkdown } from '../markdown';
import { CopyButton } from './ui/CopyButton';
import './markdown.css';
import { t } from '../i18n';

/** Opens a file or heading that the Markdown names by a relative address; without it, that stays text. */
export const OpenLocalAddress = createContext<((address: string) => void) | null>(null);

function LocalLink({ address, children }: { address: string; children: ReactNode }) {
  const open = useContext(OpenLocalAddress);
  if (!open)
    return (
      <>
        [{children}]({address})
      </>
    );
  return (
    <button type="button" className="markdown-local-link" title={address} onClick={() => open(address)}>
      {children}
    </button>
  );
}

/** Code gets a button that copies it, as in a chat. */
export const CopyCode = createContext(false);

function CodeBlock({ text }: { text: string }) {
  const block = (
    <pre tabIndex={0}>
      <code>{text}</code>
    </pre>
  );
  if (!useContext(CopyCode)) return block;
  return (
    <div className="markdown-code">
      {block}
      <CopyButton text={text} label={t('Copy code')} />
    </div>
  );
}

const inlineNodes = (nodes: Inline[]): ReactNode =>
  nodes.map((n, i) => <Fragment key={i}>{inlineNode(n)}</Fragment>);

function inlineNode(n: Inline): ReactNode {
  switch (n.type) {
    case 'text':
      return n.text;
    case 'code':
      return <code>{n.text}</code>;
    case 'break':
      return <br />;
    case 'local':
      return <LocalLink address={n.address}>{inlineNodes(n.children)}</LocalLink>;
    case 'link':
      return (
        <a href={n.href} title={n.href} target="_blank" rel="noopener noreferrer nofollow">
          {inlineNodes(n.children)}
        </a>
      );
    default:
      return createElement(n.type, null, inlineNodes(n.children));
  }
}

function blockNode(b: Block): ReactNode {
  switch (b.type) {
    case 'heading':
      // The page's own headings come first: an agent's "# Title" is below them.
      return createElement(`h${Math.min(6, b.level + 2)}`, null, inlineNodes(b.children));
    case 'paragraph':
      return <p>{inlineNodes(b.children)}</p>;
    case 'code':
      return <CodeBlock text={b.text} />;
    case 'quote':
      return <blockquote>{blockNodes(b.children)}</blockquote>;
    case 'list': {
      const items = b.items.map((item, i) => (
        // A one-line item needs no paragraph around it.
        <li key={i}>
          {item.map((child, c) => (
            <Fragment key={c}>
              {c === 0 && child.type === 'paragraph' ? inlineNodes(child.children) : blockNode(child)}
            </Fragment>
          ))}
        </li>
      ));
      return b.ordered ? <ol start={b.start}>{items}</ol> : <ul>{items}</ul>;
    }
    case 'table':
      return (
        <div className="markdown-table" tabIndex={0} role="region" aria-label={t('Table')}>
          <table>
            <thead>
              <tr>
                {b.head.map((cell, i) => (
                  <th key={i}>{inlineNodes(cell)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {b.rows.map((row, r) => (
                <tr key={r}>
                  {row.map((cell, i) => (
                    <td key={i}>{inlineNodes(cell)}</td>
                  ))}
                  {row.length < b.head.length && <td colSpan={b.head.length - row.length} />}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case 'rule':
      return <hr />;
  }
}

const blockNodes = (blocks: Block[]): ReactNode =>
  blocks.map((b, i) => <Fragment key={i}>{blockNode(b)}</Fragment>);

/** An agent's Markdown, built from React elements only: nothing it wrote is ever parsed as HTML. */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  const blocks = useMemo(() => parseMarkdown(text), [text]);
  return <div className="markdown">{blockNodes(blocks)}</div>;
});
