import type { Language, ThemeMode } from '@emberline/protocol';
import { useState } from 'react';
import { api, errorMessage } from '../../api';
import { ThemePicker } from './ThemePicker';
import { toastError } from '../../toast';
import { AccountPanel } from '../AccountPanel';
import { LanguageChoice } from '../LanguageChoice';
import { PreviewPassword } from '../PreviewPassword';
import { SettingRow } from '../ui/SettingRow';
import { SettingsGroup } from './fields';
import { UpdatesSection } from './UpdatesSection';
import { switchLanguage, t } from '../../i18n';
import { setTerminalReader, terminalReader } from '../../terminalReader';
import { Switch } from '../ui/Switch';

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

function TerminalReaderRow() {
  const [on, setOn] = useState(terminalReader);
  return (
    <SettingRow
      label={t('Screen reader in terminals')}
      summary={t('Reads out what a terminal shows. On this device, for terminals you open from now on.')}
      control={
        <Switch
          checked={on}
          ariaLabel={t('Screen reader in terminals')}
          onChange={(next) => {
            setTerminalReader(next);
            setOn(terminalReader());
          }}
        />
      }
    />
  );
}

export function GeneralSection({
  theme,
  onChangeTheme,
}: {
  theme: ThemeMode;
  onChangeTheme: (theme: ThemeMode) => void;
}) {
  return (
    <>
      <SettingsGroup title={t('Appearance')}>
        <SettingRow label={t('Theme')} control={<ThemePicker theme={theme} onChange={onChangeTheme} />} />
        <LanguageRow />
        <TerminalReaderRow />
      </SettingsGroup>
      <AccountPanel />
      <SettingsGroup title={t('Previews')}>
        <PreviewPassword />
      </SettingsGroup>
      <UpdatesSection />
    </>
  );
}
