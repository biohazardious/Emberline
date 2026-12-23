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

/** The agents of a persona in the order they take over. One that can't start now, or not on its model, is marked. */
export function ChainSummary({ chain, ready }: { chain: readonly Route[]; ready: readonly ReadyAgent[] }) {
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
    </ol>
  );
}
