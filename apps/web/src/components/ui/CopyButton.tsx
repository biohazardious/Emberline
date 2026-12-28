import { Check, Copy } from 'lucide-react';
import { useEffect, useState } from 'react';
import { copyText } from '../../clipboard';
import { t } from '../../i18n';
import { toastError } from '../../toast';

/** Copies a text that stands on the page already; the button shows for a moment that it did. */
export function CopyButton({ text, label, className }: { text: string; label: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2_000);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <button
      type="button"
      className={`icon-btn${className ? ` ${className}` : ''}`}
      aria-label={label}
      title={label}
      onClick={(e) => {
        const button = e.currentTarget;
        void copyText(text).then((ok) => {
          setCopied(ok);
          // On plain HTTP a hidden field takes the focus for the copy.
          button.focus({ preventScroll: true });
          if (!ok) toastError(t('The browser did not allow the copy. Select the text to copy it.'));
        });
      }}
    >
      {copied ? <Check className="icon" aria-hidden /> : <Copy className="icon" aria-hidden />}
      <span className="sr-only" role="status">
        {copied ? t('Copied.') : ''}
      </span>
    </button>
  );
}
