import {
  type AgentId,
  type AgentPersona,
  offeredModels,
  MAX_ROUTES,
  personaStrength,
  PROVIDER_REGISTRY,
  PROVIDER_RUNTIME,
  type ReadyAgent,
  type Route,
  withFallbacks,
} from '@emberline/protocol';
import { ArrowDown, ArrowUp, Plus, X } from 'lucide-react';
import { onOwnServer } from '../localModels';
import { Select } from './ui/Select';
import { t } from '../i18n';

export const CREDENTIAL_LABEL = {
  login: t('Sign-in'),
  api_key: t('API key'),
  credits: t('AI credits'),
} as const;

/** One persona's fallback chain: the first route is used, the next ones when quota runs out. */
export function RouteChainEditor({
  persona,
  value,
  onChange,
  enabledProviders,
  readyAgents = [],
  keyConfigured,
}: {
  /** Decides what the Auto model aims for. */
  persona: AgentPersona;
  value: Route[];
  onChange: (next: Route[]) => void;
  enabledProviders: AgentId[];
  /** A new fallback is on the first of these that is not in the chain yet. */
  readyAgents?: readonly ReadyAgent[];
  keyConfigured: Partial<Record<AgentId, boolean>>;
}) {
  const set = (index: number, patch: Partial<Route>) => {
    const next = value.map((r, i) => {
      if (i !== index) return r;
      const merged = { ...r, ...patch };
      if (patch.agent) {
        merged.model = offeredModels(patch.agent)[0]?.id ?? 'auto';
        merged.credential = PROVIDER_RUNTIME[patch.agent].credentials[0]!;
      }
      return merged;
    });
    onChange(next);
  };
  const move = (index: number, delta: -1 | 1) => {
    const next = [...value];
    const [item] = next.splice(index, 1);
    next.splice(index + delta, 0, item!);
    onChange(next);
  };
  return (
    <ol className="route-chain">
      {value.map((route, index) => {
        const providers = enabledProviders.includes(route.agent)
          ? enabledProviders
          : [route.agent, ...enabledProviders];
        const models = offeredModels(route.agent, route.model);
        return (
          // Index keys keep focus in the select being edited; every field is controlled by `value`.
          <li key={index} className="route-step">
            <span className="route-step-index mono">
              {index === 0 ? t('First') : t('Fallback {index}', { index })}
            </span>
            <Select
              className="input"
              value={route.agent}
              onChange={(chosen) => set(index, { agent: chosen as AgentId })}
              aria-label={t('Agent')}
            >
              {providers.map((agent) => (
                <option key={agent} value={agent}>
                  {PROVIDER_REGISTRY[agent].shortLabel}
                </option>
              ))}
            </Select>
            <Select
              className="input"
              value={route.model}
              onChange={(chosen) => set(index, { model: chosen as Route['model'] })}
              aria-label={t('Model')}
            >
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  {t('{label}, strength {rank} of 5', { label: m.label, rank: m.rank })}
                </option>
              ))}
              <option value="auto">
                {t('Automatic, strength {recommendedRank} of 5', {
                  recommendedRank: personaStrength(persona),
                })}
              </option>
              {route.model !== 'auto' && !models.some((m) => m.id === route.model) && (
                <option value={route.model}>{route.model}</option>
              )}
            </Select>
            {onOwnServer(route) ? (
              <span className="muted">{t('On your server')}</span>
            ) : (
              <Select
                className="input"
                value={route.credential}
                onChange={(chosen) => set(index, { credential: chosen as Route['credential'] })}
                aria-label={t('Sign-in method')}
                disabled={PROVIDER_RUNTIME[route.agent].credentials.length === 1}
              >
                {PROVIDER_RUNTIME[route.agent].credentials.map((c) => (
                  <option
                    key={c}
                    value={c}
                    disabled={c === 'api_key' && !keyConfigured[route.agent] && route.credential !== c}
                  >
                    {CREDENTIAL_LABEL[c]}
                    {c === 'api_key' && !keyConfigured[route.agent] ? t(' (no key saved)') : ''}
                  </option>
                ))}
              </Select>
            )}
            {route.credential === 'api_key' && <span className="badge badge-warn">{t('paid')}</span>}
            {route.credential === 'credits' && <span className="badge badge-warn">{t('paid')}</span>}
            {route.agent === 'antigravity' && route.credential !== 'api_key' && (
              <span className="badge badge-warn">{t('account risk')}</span>
            )}
            <span className="route-step-actions">
              <button
                type="button"
                className="icon-btn"
                onClick={() => move(index, -1)}
                disabled={index === 0}
                aria-label={t('Move up')}
              >
                <ArrowUp size={14} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="icon-btn"
                onClick={() => move(index, 1)}
                disabled={index === value.length - 1}
                aria-label={t('Move down')}
              >
                <ArrowDown size={14} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="icon-btn"
                onClick={() => onChange(value.filter((_, i) => i !== index))}
                disabled={value.length === 1}
                aria-label={t('Remove')}
              >
                <X size={14} aria-hidden="true" />
              </button>
            </span>
          </li>
        );
      })}
      {value.length < MAX_ROUTES && (
        <li>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              const longer = withFallbacks(value, readyAgents, personaStrength(persona));
              if (longer[value.length]) return onChange(longer.slice(0, value.length + 1));
              const agent = enabledProviders[0] ?? 'claude';
              onChange([
                ...value,
                {
                  agent,
                  model: offeredModels(agent)[0]?.id ?? 'auto',
                  credential: PROVIDER_RUNTIME[agent].credentials[0]!,
                },
              ]);
            }}
          >
            <Plus size={14} aria-hidden="true" /> {t('Add fallback')}
          </button>
        </li>
      )}
    </ol>
  );
}
