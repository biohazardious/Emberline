import { type AgentId, type AgentModelId, type AgentPersona, type PermissionMode } from '@emberline/protocol';
import { modeHint, MODES } from '../PermissionModePicker';
import { personaList, personaMeta } from '../PersonaBadge';
import { Switch } from '../ui/Switch';
import { AgentModelFields } from './AgentModelFields';
import { t } from '../../i18n';

export interface TaskChoices {
  /** Undefined follows the persona's own route from Settings. */
  agent: AgentId | undefined;
  model: AgentModelId;
  persona: AgentPersona;
  permissionMode: PermissionMode;
  plan: boolean;
  autoStart: boolean;
}

/** Who works on the task and how. Every field has a default, so none has to be touched. */
export function TaskOptions({
  value,
  onChange,
  onOpenSession,
  busy,
}: {
  value: TaskChoices;
  onChange: (change: Partial<TaskChoices>) => void;
  /** Starts the picked agent with nothing to do yet. */
  onOpenSession: () => void;
  busy: boolean;
}) {
  return (
    <div className="task-options">
      <AgentModelFields agent={value.agent} model={value.model} onChange={onChange} />
      {!value.plan && (
        <label title={personaMeta(value.persona).hint}>
          {t('Persona')}
          <select
            className="input"
            value={value.persona}
            onChange={(e) => onChange({ persona: e.target.value as AgentPersona })}
          >
            {personaList().map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        {t('Permissions')}
        <select
          className="input"
          value={value.permissionMode}
          onChange={(e) => onChange({ permissionMode: e.target.value as PermissionMode })}
        >
          {MODES.map((m) => (
            <option key={m.value} value={m.value}>
              {m.label}
            </option>
          ))}
        </select>
      </label>
      <p className="muted">{modeHint(value.permissionMode)}.</p>
      <Switch
        checked={value.plan}
        onChange={(plan) => onChange({ plan })}
        label={t('Plan this as several tasks first')}
      />
      {value.plan && (
        <Switch
          checked={value.autoStart}
          onChange={(autoStart) => onChange({ autoStart })}
          label={t('Start the planned tasks automatically')}
        />
      )}
      <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={onOpenSession}>
        {t('Open an empty session instead')}
      </button>
    </div>
  );
}
