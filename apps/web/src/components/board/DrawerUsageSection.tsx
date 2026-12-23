import type { TicketUsage } from '@emberline/protocol';
import { formatAgentDisplayName } from '../../agentLabel';
import { useApi } from '../../hooks/useApi';
import { language, t } from '../../i18n';
import { formatTokensCompact } from '../quota/QuotaUsageDetails';

const dollars = (usd: number) =>
  new Intl.NumberFormat(language, { style: 'currency', currency: 'USD' }).format(usd);

/** An estimate is never shown as nothing. */
const costText = (usd: number) =>
  usd < 0.01 ? t('less than {cost}', { cost: dollars(0.01) }) : dollars(usd);

function tokensLine({ runs, totalTokens, cacheReadTokens }: TicketUsage): string {
  const values = { tokens: formatTokensCompact(totalTokens), cached: formatTokensCompact(cacheReadTokens) };
  return runs === 1
    ? t('{tokens} tokens in 1 run, {cached} of them read from the cache.', values)
    : t('{tokens} tokens in {n} runs, {cached} of them read from the cache.', { ...values, n: runs });
}

function costLine({ billing, costUsd, unpriced }: TicketUsage): string | null {
  const free = billing.includes('sign_in') || billing.includes('own_server');
  if (costUsd !== null)
    return free || unpriced
      ? t('Estimated cost of the runs on an API key: {cost}, from list prices.', {
          cost: costText(costUsd),
        })
      : t('Estimated cost: {cost}, from list prices.', { cost: costText(costUsd) });
  if (unpriced) return t('Paid per use, but the cost is not known.');
  if (!billing.includes('own_server'))
    return billing.includes('sign_in') ? t("No cost of its own: it is part of the agent's plan.") : null;
  return billing.includes('sign_in')
    ? t("No cost of its own: it is part of the agent's plan or ran on your own server.")
    : t('No cost: it ran on your own server.');
}

/** What the task's runs used together, and what that cost as far as it can be known. */
export function DrawerUsageSection({ ticketId, live }: { ticketId: string; live: boolean }) {
  const { data: usage } = useApi<TicketUsage>(`/api/tickets/${ticketId}/usage`, live ? 30_000 : false);
  if (!usage || (usage.runs === 0 && usage.uncounted.length === 0)) return null;
  const cost = costLine(usage);
  const agents = usage.uncounted
    .map(({ agent, runs }) =>
      runs === 1 ? formatAgentDisplayName(agent) : `${formatAgentDisplayName(agent)} (${runs})`,
    )
    .join(', ');
  return (
    <section className="drawer-section drawer-usage" aria-labelledby="drawer-usage">
      <h2 id="drawer-usage">{t('Usage')}</h2>
      {usage.runs > 0 && <p>{tokensLine(usage)}</p>}
      {usage.tokenLimit !== null && (
        <p>
          {t('Pauses and asks you after {limit} tokens.', { limit: formatTokensCompact(usage.tokenLimit) })}
        </p>
      )}
      {cost && (
        <p>
          {cost}
          {usage.costUsd !== null && usage.unpriced && (
            <> {t('Other runs were paid per use too, at a cost that is not known.')}</>
          )}
        </p>
      )}
      {agents && (
        <p className="muted">
          {t('Not counted: {agents}. Their logs are gone or have no token counts.', { agents })}
          {usage.tokenLimit !== null && <> {t('The token limit does not stop them.')}</>}
        </p>
      )}
    </section>
  );
}
