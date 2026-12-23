import type { BrowserKeyPress } from '@emberline/protocol';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  CornerDownLeft,
  Delete,
  type LucideIcon,
} from 'lucide-react';
import { useState } from 'react';
import { t } from '../../i18n';

type Modifier = 'shift' | 'ctrl' | 'alt';

interface Key {
  /** The key's DOM name, or the character it types. */
  key: string;
  label?: string;
  /** What it types with Shift. */
  shifted?: string;
  icon?: LucideIcon;
  /** Its name for a screen reader, where the label does not say it. */
  name?: string;
  modifier?: Modifier;
  /** Its width beside the other keys of its row. */
  grow?: number;
}

const letters = (row: string): Key[] => [...row].map((key) => ({ key, shifted: key.toUpperCase() }));
const signs = (plain: string, shifted: string): Key[] =>
  [...plain].map((key, i) => ({ key, shifted: shifted[i] }));

/** The names printed on a keyboard stay as they are in every language. */
const ROWS: readonly Key[][] = [
  [
    { key: 'Escape', label: 'Esc' },
    { key: 'Tab', label: 'Tab' },
    { key: 'Home', label: 'Home' },
    { key: 'End', label: 'End' },
    { key: 'PageUp', label: 'PgUp' },
    { key: 'PageDown', label: 'PgDn' },
    { key: 'Delete', label: 'Del' },
  ],
  signs('1234567890', '!@#$%^&*()'),
  letters('qwertyuiop'),
  letters('asdfghjkl'),
  [
    { key: 'Shift', label: 'Shift', modifier: 'shift', grow: 1.6 },
    ...letters('zxcvbnm'),
    { key: 'Backspace', icon: Delete, name: 'Backspace', grow: 1.6 },
  ],
  [
    { key: 'Control', label: 'Ctrl', modifier: 'ctrl', grow: 1.6 },
    { key: 'Alt', label: 'Alt', modifier: 'alt', grow: 1.6 },
    { key: 'Space', label: t('Space'), grow: 5 },
    { key: 'Enter', icon: CornerDownLeft, name: 'Enter', grow: 1.8 },
  ],
  [
    ...signs(',.-/', '<>_?'),
    { key: 'ArrowLeft', icon: ArrowLeft, name: t('Left arrow') },
    { key: 'ArrowUp', icon: ArrowUp, name: t('Up arrow') },
    { key: 'ArrowDown', icon: ArrowDown, name: t('Down arrow') },
    { key: 'ArrowRight', icon: ArrowRight, name: t('Right arrow') },
  ],
];

/**
 * A small keyboard for the shared browser: real key presses, also those a phone's own keyboard does
 * not have. Shift, Ctrl and Alt stay down for the next key.
 */
export function BrowserKeyboard({ onPress }: { onPress: (press: BrowserKeyPress) => void }) {
  const [held, setHeld] = useState<ReadonlySet<Modifier>>(new Set());

  const press = (key: Key) => {
    if (key.modifier) {
      const next = new Set(held);
      if (!next.delete(key.modifier)) next.add(key.modifier);
      setHeld(next);
      return;
    }
    onPress({ key: key.key, ...Object.fromEntries([...held].map((modifier) => [modifier, true])) });
    if (held.size > 0) setHeld(new Set());
  };

  return (
    <div className="browser-keyboard" role="group" aria-label={t('Keyboard')}>
      {ROWS.map((row) => (
        <div key={row[0]!.key} className="browser-keyboard-row">
          {row.map((key) => (
            <button
              key={key.key}
              type="button"
              className="browser-key"
              style={key.grow ? { flexGrow: key.grow } : undefined}
              aria-label={key.name}
              aria-pressed={key.modifier ? held.has(key.modifier) : undefined}
              onClick={() => press(key)}
            >
              {key.icon ? (
                <key.icon className="icon" aria-hidden />
              ) : (
                (key.label ?? (held.has('shift') ? key.shifted : key.key))
              )}
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}
