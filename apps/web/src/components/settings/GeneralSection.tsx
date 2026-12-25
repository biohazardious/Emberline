import type { Language } from '@emberline/protocol';
import { useState } from 'react';
import { api, errorMessage } from '../../api';
import { toastError } from '../../toast';
import { AccountPanel } from '../AccountPanel';
import { LanguageChoice } from '../LanguageChoice';
import { SettingRow } from '../ui/SettingRow';
import { SettingsGroup } from './fields';
import { UpdatesSection } from './UpdatesSection';
import { switchLanguage, t } from '../../i18n';

/** The one language of Emberline: its pages on every device, its notifications and what agents write to you. */
function LanguageRow() {
  const [saving, setSaving] = useState(false);
  const choose = async (next: Language) => {
    setSaving(true);
    try {
      await api('/api/factory/settings', 'PATCH', { language: next });
      switchLanguage(next, true);
    } catch (e) {
      toastError(t('Could not save the language: {error}', { error: errorMessage(e) }));
    }
    setSaving(false);
  };
  return (
    <SettingRow
      label={t('Language')}
      summary={t('On all your devices and in notifications. What agents write stays as they wrote it.')}
      control={<LanguageChoice disabled={saving} onChoose={(next) => void choose(next)} />}
    />
  );
}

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
        <LanguageRow />
      </SettingsGroup>
      <AccountPanel />
      <UpdatesSection />
    </>
  );
}
