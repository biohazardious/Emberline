import { type AgentId, type AgentModelId, type FactorySettings, offeredModels } from '@emberline/protocol';
import { TOLD_MS, useApi } from '../../hooks/useApi';
import { t } from '../../i18n';
import { modelAfterAgentChange } from '../../runFormModel';
import { Select } from '../ui/Select';
import { agentName } from './StartNotice';

export interface AgentModel {
  /** Undefined follows the persona's own route from Settings. */
  agent: AgentId | undefined;
  model: AgentModelId;
}

export function useEnabledAgents(): AgentId[] {
  const settings = useApi<Pick<FactorySettings, 'enabledProviders'>>('/api/factory/settings', TOLD_MS);
  return settings.data?.enabledProviders ?? [];
}

/** An agent and one of its models. */
export function AgentModelFields({
  value,
  onChange,
  required = false,
}: {
  value: AgentModel;
  onChange: (change: AgentModel) => void;
  /** The agent has to be named: no Automatic. */
  required?: boolean;
}) {
  const enabled = useEnabledAgents();
  const agents = value.agent && !enabled.includes(value.agent) ? [...enabled, value.agent] : enabled;
  return (
    <>
      <label>
        {t('Agent')}
        <Select
          className="input"
          value={value.agent ?? ''}
          onChange={(chosen) => {
            const agent = (chosen || undefined) as AgentId | undefined;
            onChange({ agent, model: agent ? modelAfterAgentChange(agent, value.model) : 'auto' });
          }}
        >
          {!required && <option value="">{t('Automatic')}</option>}
          {agents.map((a) => (
            <option key={a} value={a}>
              {agentName(a)}
            </option>
          ))}
        </Select>
      </label>
      <label>
        {t('Model')}
        <Select
          className="input"
          value={value.model}
          disabled={!value.agent}
          onChange={(chosen) => onChange({ agent: value.agent, model: chosen as AgentModelId })}
        >
          <option value="auto">{t('Automatic')}</option>
          {value.agent &&
            offeredModels(value.agent, value.model).map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
        </Select>
      </label>
    </>
  );
}
