import type { ThemeMode } from '@emberline/protocol';
import { t } from '../../i18n';
import { RadioGroup } from '../ui/RadioGroup';

export const THEMES: { id: ThemeMode; label: string }[] = [
  { id: 'dark', label: t('Dark') },
  { id: 'light', label: t('Light') },
  { id: 'system', label: t('Like the device') },
];

export function ThemePicker({ theme, onChange }: { theme: ThemeMode; onChange: (theme: ThemeMode) => void }) {
  return (
    <RadioGroup className="segmented" aria-label={t('Theme')}>
      {THEMES.map(({ id, label }) => (
        <button
          key={id}
          type="button"
          role="radio"
          aria-checked={theme === id}
          className={theme === id ? 'active' : ''}
          onClick={() => onChange(id)}
        >
          {label}
        </button>
      ))}
    </RadioGroup>
  );
}
