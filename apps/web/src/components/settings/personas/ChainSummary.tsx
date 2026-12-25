import {
  getModelInfoForProvider,
  isModelOffered,
  PROVIDER_REGISTRY,
  type ReadyAgent,
  type Route,
} from '@emberline/protocol';
import { ChevronRight, TriangleAlert } from 'lucide-react';
import { t } from '../../../i18n';
import { ProviderMark } from '../../ProviderMark';

export const routeModel = (route: Route): string =>
  route.model === 'auto'
    ? t('Automatic')
    : (getModelInfoForProvider(route.agent, route.model)?.shortLabel ?? route.model);

/** Said of a chosen model the agent's own list lacks: Emberline keeps the choice, and the run says so. */
export const unlistedModelText = (route: Route): string =>
  t('{agent} does not offer {model} on your account, so it uses its default model. Pick another one here.', {
    agent: PROVIDER_REGISTRY[route.agent].shortLabel,
    model: getModelInfoForProvider(route.agent, route.model)?.label ?? route.model,
  });

/**
 * The agents of a persona in the order they take over. One that can't start now, or not on its model, is
 * marked. `brief` names the first one, and of the others only how many there are and what is wrong.
 */
export function ChainSummary({
  chain: all,
  ready,
  brief = false,
}: {
  chain: readonly Route[];
  ready: readonly ReadyAgent[];
  brief?: boolean;
}) {
  const fine = (route: Route) =>
    ready.some((r) => r.agent === route.agent) && isModelOffered(route.agent, route.model);
  const chain = brief ? all.filter((route, i) => i === 0 || !fine(route)) : all;
  const unnamed = all.length - chain.length;
  return (
    <ol className="persona-chain">
      {chain.map((route, index) => {
        const works = ready.some((r) => r.agent === route.agent);
        const offered = isModelOffered(route.agent, route.model);
        return (
          <li key={index}>
            {index > 0 && <ChevronRight className="persona-chain-then" aria-hidden="true" />}
            <span className={`persona-chain-step${works && offered ? '' : ' persona-chain-off'}`}>
              <ProviderMark id={route.agent} />
              <span className="persona-chain-agent">{PROVIDER_REGISTRY[route.agent].shortLabel}</span>
              <span className="persona-chain-model">{routeModel(route)}</span>
              {!works && (
                <span
                  className="persona-chain-warning"
                  title={t('Turned off, not installed or not signed in')}
                >
                  <TriangleAlert aria-hidden="true" />
                  {t('Not ready')}
                </span>
              )}
              {works && !offered && (
                <span className="persona-chain-warning" title={unlistedModelText(route)}>
                  <TriangleAlert aria-hidden="true" />
                  {t('Model not offered')}
                </span>
              )}
            </span>
          </li>
        );
      })}
      {unnamed > 0 && (
        <li className="muted">
          {unnamed === 1 ? t('and 1 fallback') : t('and {count} fallbacks', { count: unnamed })}
        </li>
      )}
    </ol>
  );
}
