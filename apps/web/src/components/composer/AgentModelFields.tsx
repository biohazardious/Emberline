import { type AgentId, type AgentModelId, type FactorySettings, offeredModels } from '@emberline/protocol';
import { useApi } from '../../hooks/useApi';
import { t } from '../../i18n';
import { modelAfterAgentChange } from '../../runFormModel';
import { agentName } from './StartNotice';

/** Agent and model of new work, as two labelled lists; Automatic leaves the choice to the persona. */
export function AgentModelFields({
  agent,
  model,
  onChange,
}: {
  agent: AgentId | undefined;
  model: AgentModelId;
  onChange: (choice: { agent: AgentId | undefined; model: AgentModelId }) => void;
}) {
  const settings = useApi<Pick<FactorySettings, 'enabledProviders'>>('/api/factory/settings', 15_000);
  const enabled = settings.data?.enabledProviders ?? [];
  const agents = agent && !enabled.includes(agent) ? [...enabled, agent] : enabled;
  return (
    <>
      <label>
        {t('Agent')}
        <select
          className="input"
          value={agent ?? ''}
          onChange={(e) => {
            const next = (e.target.value || undefined) as AgentId | undefined;
            onChange({ agent: next, model: next ? modelAfterAgentChange(next, model) : 'auto' });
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
          value={model}
          disabled={!agent}
          onChange={(e) => onChange({ agent, model: e.target.value as AgentModelId })}
        >
          <option value="auto">{t('Automatic')}</option>
          {agent &&
            offeredModels(agent, model).map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
        </select>
      </label>
    </>
  );
}
