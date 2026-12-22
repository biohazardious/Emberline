import {
  type AgentId,
  type AgentModelId,
  type AgentPersona,
  type FactorySettings,
  getModelsForProvider,
  type PermissionMode,
} from '@emberline/protocol';
import { useApi } from '../../hooks/useApi';
import { modelAfterAgentChange } from '../../runFormModel';
import { modeHint, MODES } from '../PermissionModePicker';
import { PERSONA_BY_ID, PERSONA_LIST } from '../PersonaBadge';
import { Switch } from '../ui/Switch';
import { agentName } from './StartNotice';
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
  const settings = useApi<Pick<FactorySettings, 'enabledProviders'>>('/api/factory/settings', 15_000);
  const enabled = settings.data?.enabledProviders ?? [];
  const agents = value.agent && !enabled.includes(value.agent) ? [...enabled, value.agent] : enabled;
  return (
    <div className="task-options">
      <label>
        {t('Agent')}
        <select
          className="input"
          value={value.agent ?? ''}
          onChange={(e) => {
            const agent = (e.target.value || undefined) as AgentId | undefined;
            onChange({ agent, model: agent ? modelAfterAgentChange(agent, value.model) : 'auto' });
          }}
        >
          <option value="">{t('Automatic')}</option>
          {agents.map((a) => (
            <option key={a} value={a}>
              {agentName(a)}
            </option>
          ))}
        </select>
      </label>
      <label>
        {t('Model')}
        <select
          className="input"
          value={value.model}
          disabled={!value.agent}
          onChange={(e) => onChange({ model: e.target.value as AgentModelId })}
        >
          <option value="auto">{t('Automatic')}</option>
          {value.agent &&
            getModelsForProvider(value.agent).map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
        </select>
      </label>
      {!value.plan && (
        <label title={PERSONA_BY_ID[value.persona].hint}>
          {t('Persona')}
          <select
            className="input"
            value={value.persona}
            onChange={(e) => onChange({ persona: e.target.value as AgentPersona })}
          >
            {PERSONA_LIST.map((p) => (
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
