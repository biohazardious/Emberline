import {
  type AgentId,
  type AgentModelId,
  type AgentPersona,
  coerceModelForProvider,
  getModelInfoForProvider,
  getModelsForProvider,
} from '@emberline/protocol';
import { agentName } from '../composer/StartNotice';

/** "Claude Opus": who a planned task goes to. */
export function agentChoiceText(agent: AgentId, model: AgentModelId): string {
  const known = coerceModelForProvider(agent, model);
  const info = known === 'auto' ? undefined : getModelInfoForProvider(agent, known);
  if (!info) return `${agentName(agent)}, automatic model`;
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
        Agent
        <select
          className="input"
          value={agent}
          disabled={disabled}
          onChange={(e) => {
            const next = e.target.value as AgentId;
            onChange(next, coerceModelForProvider(next, model, persona));
          }}
        >
          {agents.map((id) => (
            <option key={id} value={id}>
              {agentName(id)}
            </option>
          ))}
        </select>
      </label>
      <label>
        Model
        <select
          className="input"
          value={coerceModelForProvider(agent, model, persona)}
          disabled={disabled}
          onChange={(e) => onChange(agent, e.target.value as AgentModelId)}
        >
          <option value="auto">Automatic</option>
          {getModelsForProvider(agent)
            .filter((m) => m.id !== 'auto')
            .map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
        </select>
      </label>
      <button type="button" className="btn btn-sm" onClick={onClose}>
        Done
      </button>
    </div>
  );
}
