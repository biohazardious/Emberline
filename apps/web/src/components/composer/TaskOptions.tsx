import type { AgentPersona, PermissionMode } from '@emberline/protocol';
import { modeHint, MODES } from '../PermissionModePicker';
import { personaList, personaMeta } from '../PersonaBadge';
import { LabelField } from '../LabelField';
import { Switch } from '../ui/Switch';
import { type AgentModel, AgentModelFields } from './AgentModelFields';
import { Select } from '../ui/Select';
import { t } from '../../i18n';

export interface TaskChoices extends AgentModel {
  persona: AgentPersona;
  permissionMode: PermissionMode;
  plan: boolean;
  autoStart: boolean;
  labels: string[];
}

/** Who works on the task and how. Every field has a default, so none has to be touched. */
export function TaskOptions({
  value,
  onChange,
  onOpenSession,
  busy,
  acrossGroup = false,
  knownLabels,
}: {
  value: TaskChoices;
  onChange: (change: Partial<TaskChoices>) => void;
  /** Starts the picked agent with nothing to do yet. */
  onOpenSession: () => void;
  busy: boolean;
  /** A plan for a group: who makes it and what comes after are set. */
  acrossGroup?: boolean;
  /** The labels in use in the project. */
  knownLabels: readonly string[];
}) {
  const persona = personaMeta(value.persona);
  return (
    <div className="task-options">
      <AgentModelFields value={value} onChange={onChange} />
      {!value.plan && !acrossGroup && (
        <label>
          {t('Persona')}
          <Select
            className="input"
            value={value.persona}
            onChange={(chosen) => onChange({ persona: chosen as AgentPersona })}
          >
            {personaList().map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </Select>
        </label>
      )}
      <label>
        {t('Permissions')}
        <Select
          className="input"
          value={value.permissionMode}
          onChange={(chosen) => onChange({ permissionMode: chosen as PermissionMode })}
        >
          {MODES.map((m) => (
            <option key={m.value} value={m.value}>
              {m.label}
            </option>
          ))}
        </Select>
      </label>
      {!value.plan && !acrossGroup && persona.hint && (
        <p className="muted">
          {persona.label}: {persona.hint}.
        </p>
      )}
      <p className="muted">{modeHint(value.permissionMode)}.</p>
      {!value.plan && !acrossGroup && (
        <LabelField
          id="task-labels"
          labels={value.labels}
          known={knownLabels}
          onChange={(labels) => onChange({ labels })}
        />
      )}
      {!acrossGroup && (
        <Switch
          checked={value.plan}
          onChange={(plan) => onChange({ plan })}
          label={t('Plan this as several tasks first')}
        />
      )}
      {value.plan && !acrossGroup && (
        <Switch
          checked={value.autoStart}
          onChange={(autoStart) => onChange({ autoStart })}
          label={t('Start the planned tasks automatically')}
        />
      )}
      {!acrossGroup && (
        <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={onOpenSession}>
          {t('Open an empty session instead')}
        </button>
      )}
    </div>
  );
}
