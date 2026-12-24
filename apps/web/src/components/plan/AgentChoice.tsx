import {
  type AgentId,
  type AgentModelId,
  type AgentPersona,
  coerceModelForProvider,
  getModelInfoForProvider,
  offeredModels,
  pickModelForProvider,
} from '@emberline/protocol';
import { agentName } from '../composer/StartNotice';
import { Select } from '../ui/Select';
import { t } from '../../i18n';

/** "Claude Opus": who a planned task goes to. */
export function agentChoiceText(agent: AgentId, model: AgentModelId): string {
  const known = coerceModelForProvider(agent, model);
  const info = known === 'auto' ? undefined : getModelInfoForProvider(agent, known);
  if (!info) return t('{agentName}, automatic model', { agentName: agentName(agent) });
  // Most names of a model already start with the agent's: "Claude Opus".
  return info.label.startsWith(agentName(agent)) ? info.label : `${agentName(agent)}, ${info.label}`;
}

/** Picks the agent and model a planned task starts with. */
export function AgentChoice({
  agent,
  model,
  persona,
  enabled,
  disabled,
  onChange,
  onClose,
}: {
  agent: AgentId;
  model: AgentModelId;
  persona: AgentPersona;
  enabled: readonly AgentId[];
  disabled: boolean;
  onChange: (agent: AgentId, model: AgentModelId) => void;
  onClose: () => void;
}) {
  const agents = enabled.includes(agent) ? enabled : [agent, ...enabled];
  return (
    <div className="plan-agent">
      <label>
        {t('Agent')}
        <Select
          className="input"
          value={agent}
          disabled={disabled}
          onChange={(chosen) => {
            const next = chosen as AgentId;
            onChange(next, pickModelForProvider(next, model, persona));
          }}
        >
          {agents.map((id) => (
            <option key={id} value={id}>
              {agentName(id)}
            </option>
          ))}
        </Select>
      </label>
      <label>
        {t('Model')}
        <Select
          className="input"
          value={coerceModelForProvider(agent, model, persona)}
          disabled={disabled}
          onChange={(chosen) => onChange(agent, chosen as AgentModelId)}
        >
          <option value="auto">{t('Automatic')}</option>
          {offeredModels(agent, model)
            .filter((m) => m.id !== 'auto')
            .map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
        </Select>
      </label>
      <button type="button" className="btn btn-sm" onClick={onClose}>
        {t('Done')}
      </button>
    </div>
  );
}
