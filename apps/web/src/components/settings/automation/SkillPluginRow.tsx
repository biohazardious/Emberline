import type { SkillPluginEntry } from '@emberline/protocol';
import { SettingRow } from '../../ui/SettingRow';
import { Switch } from '../../ui/Switch';
import { AccessField, ProjectAccessField } from './AccessField';
import { t } from '../../../i18n';

export function SkillPluginRow({
  skill,
  onToggleEnabled,
  onUpdate,
  onRemove,
}: {
  skill: SkillPluginEntry;
  onToggleEnabled: (id: string) => void;
  onUpdate: (id: string, patch: Partial<SkillPluginEntry>) => void;
  onRemove: (id: string) => void;
}) {
  return (
    <SettingRow
      label={t(skill.name)}
      summary={t(skill.description)}
      control={
        <>
          {!skill.builtIn && (
            <button
              type="button"
              className="btn btn-sm btn-ghost danger"
              aria-label={t('Remove {name}', { name: skill.name })}
              onClick={() => onRemove(skill.id)}
            >
              {t('Remove')}
            </button>
          )}
          <Switch
            checked={skill.enabled}
            onChange={() => onToggleEnabled(skill.id)}
            ariaLabel={t('Enable {name}', { name: skill.name })}
          />
        </>
      }
      details={
        <div className="settings-detail-stack">
          <div className="settings-detail-meta">
            <span className="badge mono">{skill.category.toUpperCase()}</span>
            <span className="badge mono">{skill.builtIn ? t('Built-in') : t('Custom')}</span>
          </div>

          <label className="field">
            <span>{t('Rule text')}</span>
            <textarea
              className="input mono"
              rows={3}
              aria-label={t('Rule text for {name}', { name: skill.name })}
              value={skill.instructions}
              onChange={(e) => onUpdate(skill.id, { instructions: e.target.value })}
            />
          </label>

          <AccessField
            name={t(skill.name)}
            personas={skill.personas}
            onChange={(personas) => onUpdate(skill.id, { personas })}
          />
          <ProjectAccessField
            name={t(skill.name)}
            projects={skill.projects}
            onChange={(projects) => onUpdate(skill.id, { projects })}
          />
        </div>
      }
    />
  );
}
