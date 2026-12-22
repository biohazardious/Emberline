import { AccountPanel } from '../AccountPanel';
import { SettingRow } from '../ui/SettingRow';
import { SettingsGroup } from './fields';
import { UpdatesSection } from './UpdatesSection';
import { t } from '../../i18n';

export function GeneralSection({
  theme,
  onChangeTheme,
}: {
  theme: 'dark' | 'light';
  onChangeTheme: (theme: 'dark' | 'light') => void;
}) {
  return (
    <>
      <SettingsGroup title={t('Appearance')}>
        <SettingRow
          label={t('Theme')}
          control={
            <div className="segmented" role="radiogroup" aria-label={t('Theme')}>
              {(['dark', 'light'] as const).map((id) => (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={theme === id}
                  className={theme === id ? 'active' : ''}
                  onClick={() => onChangeTheme(id)}
                >
                  {id === 'dark' ? t('Dark') : t('Light')}
                </button>
              ))}
            </div>
          }
        />
      </SettingsGroup>
      <AccountPanel />
      <UpdatesSection />
    </>
  );
}
