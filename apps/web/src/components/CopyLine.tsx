import { type ReactNode, useState } from 'react';
import { copyText } from '../clipboard';
import { CopyFallback } from './CopyFallback';
import './settings/settings-panels.css';
import { t } from '../i18n';

/**
 * A text to copy, with Copy and any other actions beside it. A copy the browser blocks (plain HTTP)
 * shows the text in a field to copy by hand.
 */
export function CopyLine({
  text,
  what,
  copyLabel,
  children,
}: {
  text: string;
  /** What the text is, for the field to copy by hand ("public key"). */
  what: string;
  copyLabel: string;
  /** More buttons in the same row, after Copy. */
  children?: ReactNode;
}) {
  // The text copied (or to copy by hand): a new one shows neither for the old one.
  const [copied, setCopied] = useState<string | null>(null);
  const [manual, setManual] = useState<string | null>(null);
  const copy = async () => {
    setCopied(null);
    const ok = await copyText(text);
    setCopied(ok ? text : null);
    setManual(ok ? null : text);
  };
  return (
    <div className="ssh-key-line-block">
      <code className="ssh-key-line mono">{text}</code>
      <div className="actions">
        <button type="button" className="btn btn-sm" onClick={() => void copy()}>
          {copyLabel}
        </button>
        {children}
      </div>
      <p className="muted small" role="status">
        {copied === text ? t('Copied.') : ''}
      </p>
      {manual === text && <CopyFallback text={text} what={what} onClose={() => setManual(null)} />}
    </div>
  );
}
