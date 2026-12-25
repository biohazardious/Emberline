import { SettingsGroup, SwitchRow, TypedForm, useTypedFields } from './fields';
import type { SettingsForm } from './useSettingsForm';
import { t } from '../../i18n';

export function FinishedWorkSection({ form: { settings, save, error } }: { form: SettingsForm }) {
  const { commitIdentity } = settings;
  const fields = useTypedFields(
    'settings/autopilot/identity',
    { name: commitIdentity.name, email: commitIdentity.email },
    ({ name = commitIdentity.name, email = commitIdentity.email }) =>
      save({ commitIdentity: { name: name.trim(), email: email.trim() } }),
  );
  return (
    <TypedForm fields={fields} error={error}>
      <SettingsGroup title={t('When an agent finishes')}>
        <SwitchRow
          label={t('Merge when checks pass')}
          summary={t(
            'Work that passes every check is merged into main and its task is done, without waiting for you.',
          )}
          details={t(
            'Off: finished work waits in Ready to review until you merge it. On: work with conflicts, blocking comments or a failed check still waits for you. A project can choose for itself in its settings.',
          )}
          checked={settings.mergeWhenChecksPass}
          onChange={(mergeWhenChecksPass) => void save({ mergeWhenChecksPass })}
        />
        <SwitchRow
          label={t('Review by a second agent')}
          summary={t('Another agent reads the finished work before you do.')}
          details={t(
            'It needs a second agent that is on and signed in. What it finds goes back to the first agent once, then waits for you.',
          )}
          checked={settings.crossProviderCritic}
          onChange={(crossProviderCritic) => void save({ crossProviderCritic })}
        />
      </SettingsGroup>
      <SettingsGroup
        title={t('Commit identity')}
        help={t('Commits by agents and by Emberline carry this name, unless a project has its own.')}
      >
        <div className="settings-commit-grid">
          <label className="field">
            {t('Name')}
            <input className="input" maxLength={100} autoComplete="off" required {...fields.field('name')} />
          </label>
          <label className="field">
            {t('Email')}
            <input
              className="input"
              type="email"
              maxLength={254}
              autoComplete="off"
              required
              {...fields.field('email')}
            />
          </label>
        </div>
      </SettingsGroup>
    </TypedForm>
  );
}
