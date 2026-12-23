import { getModelInfoForProvider, PROVIDER_REGISTRY, type ReadyAgent, type Route } from '@emberline/protocol';
import { ChevronRight, TriangleAlert } from 'lucide-react';
import { t } from '../../../i18n';
import { ProviderMark } from '../../ProviderMark';

export const routeModel = (route: Route): string =>
  route.model === 'auto'
    ? t('Automatic')
    : (getModelInfoForProvider(route.agent, route.model)?.shortLabel ?? route.model);

/** The agents of a persona in the order they take over. One that can't start now is marked. */
export function ChainSummary({ chain, ready }: { chain: readonly Route[]; ready: readonly ReadyAgent[] }) {
  return (
    <ol className="persona-chain">
      {chain.map((route, index) => {
        const works = ready.some((r) => r.agent === route.agent);
        return (
          <li key={index}>
            {index > 0 && <ChevronRight className="persona-chain-then" aria-hidden="true" />}
            <span className={`persona-chain-step${works ? '' : ' persona-chain-off'}`}>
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
            </span>
          </li>
        );
      })}
    </ol>
  );
}
