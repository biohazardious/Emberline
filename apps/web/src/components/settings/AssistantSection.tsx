import {
  type AgentId,
  ASSISTANT_FALLBACKS_MAX,
  type AssistantRoute,
  type AssistantView,
  isLocalModel,
  localModelName,
  offeredModels,
  type UpdateAssistantSettingsBody,
} from '@emberline/protocol';
import { useState } from 'react';
import { api, errorMessage } from '../../api';
import { saySaved } from '../../savedNotice';
import { useApi } from '../../hooks/useApi';
import { formatTokensCompact } from '../quota/QuotaUsageDetails';
import { agentName } from '../composer/StartNotice';
import { ViewErrorBanner, ViewLoadingState } from '../ErrorBoundary';
import { Select } from '../ui/Select';
import { SettingRow } from '../ui/SettingRow';
import { NumberRow, SettingsGroup, SwitchRow, TypedForm, useTypedFields } from './fields';
import { t } from '../../i18n';

/** The model an agent answers with until another is chosen. Automatic is Claude's small, fast one. */
const firstModel = (agent: AgentId, local: LocalModels): string =>
  agent === 'opencode' ? (local[0]?.id ?? 'auto') : 'auto';

/** The models to choose from. Those on the person's own servers stand under Local model only. */
function modelsOf(
  agent: AgentId,
  local: LocalModels,
  keep?: string,
): { id: string; label: string; rank: number }[] {
  if (agent !== 'opencode') return offeredModels(agent, keep).filter((m) => !isLocalModel(m.id));
  const gone = keep && !local.some((m) => m.id === keep) ? [{ id: keep, label: localModelName(keep) }] : [];
  return [...local, ...gone].map((m) => ({ ...m, rank: 3 }));
}

type LocalModels = AssistantView['localModels'];

const same = (a: AssistantRoute, b: AssistantRoute): boolean => a.agent === b.agent && a.model === b.model;

/** The agent with the model it starts on, or its next one where that is asked already. Null: all are. */
function newRoute(
  agent: AgentId,
  asked: readonly AssistantRoute[],
  local: LocalModels,
): AssistantRoute | null {
  const first = firstModel(agent, local);
  const offered = modelsOf(agent, local);
  // The next one is a model of about the same size.
  const size = offered.find((m) => m.id === first)?.rank ?? 3;
  const near = offered.toSorted((a, b) => Math.abs(a.rank - size) - Math.abs(b.rank - size));
  const models = [first, ...near.map((m) => m.id)];
  const free = models.find((model) => !asked.some((r) => same(r, { agent, model })));
  return free ? { agent, model: free } : null;
}

function RouteFields({
  value,
  ready,
  local,
  none,
  asked = [],
  onChange,
}: {
  value: AssistantRoute | null;
  ready: readonly AgentId[];
  local: LocalModels;
  /** The choice of nobody, where that is allowed. */
  none?: string;
  /** All that are asked: nobody is offered twice. */
  asked?: readonly AssistantRoute[];
  onChange: (route: AssistantRoute | null) => void;
}) {
  const free = ready.filter((agent) => agent === value?.agent || newRoute(agent, asked, local));
  const agents = value && !free.includes(value.agent) ? [...free, value.agent] : free;
  const taken = (model: string) =>
    value !== null && model !== value.model && asked.some((r) => same(r, { ...value, model }));
  return (
    <div className="settings-pair">
      <Select
        className="input"
        aria-label={t('Agent')}
        value={value?.agent ?? ''}
        onChange={(chosen) => {
          const agent = agents.find((a) => a === chosen);
          onChange(agent ? newRoute(agent, asked, local) : null);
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
          {value.agent !== 'opencode' && !taken('auto') && <option value="auto">{t('Automatic')}</option>}
          {modelsOf(value.agent, local, value.model)
            .filter((m) => !taken(m.id))
            .map((m) => (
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
      saySaved();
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

  return <AssistantSettings view={view} save={save} error={error} />;
}

function AssistantSettings({
  view,
  save,
  error,
}: {
  view: AssistantView;
  save: (patch: UpdateAssistantSettingsBody) => Promise<boolean>;
  error: string | null;
}) {
  const fields = useTypedFields(
    'settings/assistant/limit',
    { dailyTokenLimit: String(view.dailyTokenLimit ?? 0) },
    ({ dailyTokenLimit }) => {
      // Emptied, and hidden since by turning the assistant off: no wish for no limit.
      const next = Number(dailyTokenLimit || view.dailyTokenLimit);
      return save({ dailyTokenLimit: next === 0 ? null : Math.max(10_000, next) });
    },
  );
  const { today } = view;
  const asked = [view.route, ...view.fallbacks].filter((r) => r !== null);
  const more =
    view.fallbacks.length === 0 || view.ready.some((agent) => newRoute(agent, asked, view.localModels));
  return (
    <TypedForm fields={fields} error={error}>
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
                  local={view.localModels}
                  onChange={(route) => route && void save({ route })}
                />
              }
            />
            <SettingRow
              label={t('If that fails')}
              summary={
                view.fallbacks.length === 0
                  ? t('Nobody answers instead.')
                  : view.fallbacks.length === 1
                    ? t('1 other is asked.')
                    : t('{count} others are asked, in this order.', { count: view.fallbacks.length })
              }
              detailsLabel={t('Change')}
              details={
                <div className="settings-routes">
                  {[...view.fallbacks, ...(more ? [null] : [])]
                    .slice(0, ASSISTANT_FALLBACKS_MAX)
                    .map((fallback, i) => (
                      // Index keys keep focus in the field being changed.
                      <RouteFields
                        key={i}
                        value={fallback}
                        ready={view.ready}
                        local={view.localModels}
                        none={fallback ? t('Remove') : i === 0 ? t('Nobody') : t('Add another')}
                        asked={asked}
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
              field={fields.field('dailyTokenLimit')}
              min={0}
              max={100_000_000}
            />
            <SwitchRow
              label={t('Start without asking')}
              summary={t(
                'Its tasks start at once, without your yes. It still asks after it read a file of yours, for a new project, for a merge or a push that the project does not do by itself, and for every deploy.',
              )}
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
    </TypedForm>
  );
}
