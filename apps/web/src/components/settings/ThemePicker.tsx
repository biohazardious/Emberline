import type { ThemeMode } from '@emberline/protocol';
import { t } from '../../i18n';

export const THEMES: { id: ThemeMode; label: string }[] = [
  { id: 'dark', label: t('Dark') },
  { id: 'light', label: t('Light') },
  { id: 'system', label: t('Like the device') },
];

export function ThemePicker({ theme, onChange }: { theme: ThemeMode; onChange: (theme: ThemeMode) => void }) {
  return (
    <div className="segmented" role="radiogroup" aria-label={t('Theme')}>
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
    </div>
  );
}
