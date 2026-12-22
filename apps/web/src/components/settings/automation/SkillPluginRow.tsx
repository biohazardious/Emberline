import type { SkillPluginEntry } from '@emberline/protocol';
import { SettingRow } from '../../ui/SettingRow';
import { Switch } from '../../ui/Switch';
import { AccessField } from './AccessField';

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
      label={skill.name}
      summary={skill.description}
      control={
        <>
          {!skill.builtIn && (
            <button
              type="button"
              className="btn btn-sm btn-ghost danger"
              aria-label={`Remove ${skill.name}`}
              onClick={() => onRemove(skill.id)}
            >
              Remove
            </button>
          )}
          <Switch
            checked={skill.enabled}
            onChange={() => onToggleEnabled(skill.id)}
            ariaLabel={`Enable ${skill.name}`}
          />
        </>
      }
      details={
        <div className="settings-detail-stack">
          <div className="settings-detail-meta">
            <span className="badge mono">{skill.category.toUpperCase()}</span>
            <span className="badge mono">{skill.builtIn ? 'Built-in' : 'Custom'}</span>
          </div>

          <label className="field">
            <span>Rule text</span>
            <textarea
              className="input mono"
              rows={3}
              aria-label={`Rule text for ${skill.name}`}
              value={skill.instructions}
              onChange={(e) => onUpdate(skill.id, { instructions: e.target.value })}
            />
          </label>

          <AccessField
            name={skill.name}
            personas={skill.personas}
            onChange={(personas) => onUpdate(skill.id, { personas })}
          />
        </div>
      }
    />
  );
}
