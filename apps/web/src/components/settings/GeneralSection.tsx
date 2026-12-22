import { AccountPanel } from '../AccountPanel';
import { SettingRow } from '../ui/SettingRow';
import { SettingsGroup } from './fields';
import { UpdatesSection } from './UpdatesSection';

export function GeneralSection({
  theme,
  onChangeTheme,
}: {
  theme: 'dark' | 'light';
  onChangeTheme: (theme: 'dark' | 'light') => void;
}) {
  return (
    <>
      <SettingsGroup title="Appearance">
        <SettingRow
          label="Theme"
          control={
            <div className="segmented" role="radiogroup" aria-label="Theme">
              {(['dark', 'light'] as const).map((id) => (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={theme === id}
                  className={theme === id ? 'active' : ''}
                  onClick={() => onChangeTheme(id)}
                >
                  {id === 'dark' ? 'Dark' : 'Light'}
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
