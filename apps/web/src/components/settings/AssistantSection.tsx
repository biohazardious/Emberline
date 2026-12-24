import {
  type AgentId,
  ASSISTANT_FALLBACKS_MAX,
  type AssistantRoute,
  type AssistantView,
  offeredModels,
  type UpdateAssistantSettingsBody,
} from '@emberline/protocol';
import { useState } from 'react';
import { api, errorMessage } from '../../api';
import { useApi } from '../../hooks/useApi';
import { formatTokensCompact } from '../quota/QuotaUsageDetails';
import { agentName } from '../composer/StartNotice';
import { ViewErrorBanner, ViewLoadingState } from '../ErrorBoundary';
import { Select } from '../ui/Select';
import { SettingRow } from '../ui/SettingRow';
import { NumberRow, SettingsGroup, SwitchRow } from './fields';
import { t } from '../../i18n';

/** The model an agent answers with until another is chosen: small ones answer fast. */
const firstModel = (agent: AgentId): string =>
  agent === 'claude' ? 'haiku' : agent === 'opencode' ? (offeredModels(agent)[0]?.id ?? 'auto') : 'auto';

const same = (a: AssistantRoute, b: AssistantRoute): boolean => a.agent === b.agent && a.model === b.model;

/** The agent with the model it starts on, or its next one where that is asked already. */
function newRoute(agent: AgentId, asked: readonly AssistantRoute[]): AssistantRoute {
  const first = firstModel(agent);
  const offered = offeredModels(agent);
  // The next one is a model of about the same size.
  const size = offered.find((m) => m.id === first)?.rank ?? 3;
  const near = offered.toSorted((a, b) => Math.abs(a.rank - size) - Math.abs(b.rank - size));
  const models = [first, ...near.map((m) => m.id)];
  const free = models.find((model) => !asked.some((r) => same(r, { agent, model })));
  return { agent, model: free ?? first };
}

function RouteFields({
  value,
  ready,
  none,
  asked = [],
  onChange,
}: {
  value: AssistantRoute | null;
  ready: readonly AgentId[];
  /** The choice of nobody, where that is allowed. */
  none?: string;
  /** The others that are asked: a new choice is none of these. */
  asked?: readonly AssistantRoute[];
  onChange: (route: AssistantRoute | null) => void;
}) {
  const agents = value && !ready.includes(value.agent) ? [...ready, value.agent] : ready;
  return (
    <div className="settings-pair">
      <Select
        className="input"
        aria-label={t('Agent')}
        value={value?.agent ?? ''}
        onChange={(chosen) => {
          const agent = agents.find((a) => a === chosen);
          onChange(agent ? newRoute(agent, asked) : null);
        }}
      >
        {none ? (
          <option value="">{none}</option>
        ) : (
          !value && (
            <option value="" disabled>
              {t('Choose an agent')}
            </option>
          )
        )}
        {agents.map((agent) => (
          <option key={agent} value={agent}>
            {agent === 'opencode' ? t('Local model') : agentName(agent)}
          </option>
        ))}
      </Select>
      {value && (
        <Select
          className="input"
          aria-label={t('Model')}
          value={value.model}
          onChange={(model) => onChange({ ...value, model })}
        >
          {value.agent !== 'claude' && value.agent !== 'opencode' && (
            <option value="auto">{t('Automatic')}</option>
          )}
          {offeredModels(value.agent, value.model).map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </Select>
      )}
    </div>
  );
}

/** The assistant behind the round button: who answers, how much it may use, and what it may do. */
export function AssistantSection() {
  const query = useApi<AssistantView>('/api/assistant', 15_000);
  const [error, setError] = useState<string | null>(null);
  const view = query.data;
  const save = async (patch: UpdateAssistantSettingsBody): Promise<boolean> => {
    setError(null);
    try {
      query.setData(await api<AssistantView>('/api/assistant', 'PATCH', patch));
      return true;
    } catch (e) {
      setError(errorMessage(e));
      return false;
    }
  };

  if (!view)
    return query.error ? (
      <ViewErrorBanner
        label={t("Could not load the assistant's settings")}
        error={query.error}
        onRetry={query.refresh}
      />
    ) : (
      <ViewLoadingState label={t('Loading the settings…')} />
    );

  const { today } = view;
  return (
    <>
      <SettingsGroup title={t('Assistant')}>
        <SwitchRow
          label={t('Show the assistant')}
          summary={t('A button on every page to ask about your projects and start tasks.')}
          checked={view.enabled}
          onChange={(enabled) => void save({ enabled })}
        />
        {view.enabled && (
          <>
            <SettingRow
              label={t('Who answers')}
              summary={t('A small model is fast and uses little.')}
              control={
                <RouteFields
                  value={view.route}
                  ready={view.ready}
                  onChange={(route) => route && void save({ route })}
                />
              }
            />
            <SettingRow
              label={t('If that fails')}
              summary={t('Another model or another agent, asked in this order.')}
              control={
                <div className="settings-routes">
                  {[...view.fallbacks, null].slice(0, ASSISTANT_FALLBACKS_MAX).map((fallback, i) => (
                    // Index keys keep focus in the field being changed.
                    <RouteFields
                      key={i}
                      value={fallback}
                      ready={view.ready}
                      none={fallback ? t('Remove') : i === 0 ? t('Nobody') : t('Add another')}
                      asked={[view.route, ...view.fallbacks].filter((r) => r !== null)}
                      onChange={(route) =>
                        void save({
                          fallbacks: [
                            ...view.fallbacks.slice(0, i),
                            ...(route ? [route] : []),
                            ...view.fallbacks.slice(i + 1),
                          ],
                        })
                      }
                    />
                  ))}
                </div>
              }
            />
            <NumberRow
              label={t('Tokens a day')}
              summary={
                today.estimated
                  ? t('0 for no limit. Used today: about {tokens}.', {
                      tokens: formatTokensCompact(today.tokens),
                    })
                  : t('0 for no limit. Used today: {tokens}.', { tokens: formatTokensCompact(today.tokens) })
              }
              value={view.dailyTokenLimit ?? 0}
              min={0}
              max={100_000_000}
              onSave={(next) => save({ dailyTokenLimit: next === 0 ? null : Math.max(10_000, next) })}
            />
            <SwitchRow
              label={t('Start without asking')}
              summary={t('Its tasks start at once, without your yes.')}
              checked={view.startWithoutAsking}
              onChange={(startWithoutAsking) => void save({ startWithoutAsking })}
            />
          </>
        )}
      </SettingsGroup>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}
