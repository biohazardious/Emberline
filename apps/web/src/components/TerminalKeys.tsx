import { useState } from 'react';
import { t } from '../i18n';

/** Keys that are hard to type on a phone keyboard. */
const MOBILE_KEYS: { label: string; seq: string }[] = [
  { label: 'Enter', seq: '\r' },
  { label: 'Esc', seq: '\x1b' },
  { label: 'Tab', seq: '\t' },
  { label: '^C', seq: '\x03' },
  { label: '^D', seq: '\x04' },
  { label: '↑', seq: '\x1b[A' },
  { label: '↓', seq: '\x1b[B' },
  { label: '←', seq: '\x1b[D' },
  { label: '→', seq: '\x1b[C' },
];

interface Props {
  onKey: (seq: string) => void;
  onPaste: (text: string) => void;
}

/**
 * What a phone needs beside a terminal. The terminal reads the keyboard through a field nobody sees, so
 * there is nothing to press long for the phone's own Paste, and a page on plain HTTP may not read the
 * clipboard. Paste therefore opens a real field.
 */
export function TerminalKeys({ onKey, onPaste }: Props) {
  const [text, setText] = useState<string | null>(null);
  return (
    <div className="term-keys">
      {text !== null && (
        <form
          className="term-paste"
          onSubmit={(e) => {
            e.preventDefault();
            // A copied code often brings the line break after it.
            const clean = text.replace(/\s+$/, '');
            if (clean) onPaste(clean);
            setText(null);
          }}
        >
          <textarea
            className="input"
            rows={2}
            maxLength={60_000}
            aria-label={t('Text to paste')}
            placeholder={t('Press long here and choose Paste')}
            autoCapitalize="off"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            autoFocus
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <button type="submit" className="btn btn-primary" disabled={!text.trim()}>
            {t('Insert')}
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => setText(null)}>
            {t('Cancel')}
          </button>
        </form>
      )}
      <div className="keybar" role="toolbar" aria-label={t('Terminal keys')}>
        <button
          type="button"
          className="key"
          aria-expanded={text !== null}
          onClick={() => setText((open) => (open === null ? '' : null))}
        >
          {t('Paste')}
        </button>
        {MOBILE_KEYS.map((key) => (
          <button
            key={key.label}
            type="button"
            className="key"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onKey(key.seq)}
          >
            {key.label}
          </button>
        ))}
      </div>
    </div>
  );
}
