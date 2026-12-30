import type { MonthlyCosts } from '@emberline/protocol';
import { COST_LIMIT_MAX, COST_LIMIT_MIN } from '@emberline/protocol';
import { type ReactNode, useState } from 'react';
import { Link } from 'wouter';
import { projectSettingsPath } from '../../projectSettingsSections';
import { formatAgentDisplayName } from '../../agentLabel';
import { api, errorMessage } from '../../api';
import { useApi } from '../../hooks/useApi';
import { dateLocale, t } from '../../i18n';
import { costText, dollars } from '../../money';
import { saySaved } from '../../savedNotice';
import { QuotaMeterBar } from '../quota/QuotaUsageDetails';
import { SectionState } from '../SectionState';
import { Disclosure } from '../ui/Disclosure';
import { NumberRow, SettingsGroup, TypedForm, useTypedFields } from './fields';

/** "January 2027", from core's own calendar. */
const monthName = (month: string): string =>
  new Date(`${month}-15T12:00:00`).toLocaleDateString(dateLocale, { month: 'long', year: 'numeric' });

const dayName = (iso: string): string =>
  new Date(iso).toLocaleDateString(dateLocale, { day: 'numeric', month: 'long' });

function CostTable({
  caption,
  rows,
}: {
  caption: string;
  rows: (Pick<MonthlyCosts, 'paidUsd' | 'planUsd'> & { key?: string; name: ReactNode })[];
}) {
  return (
    <div className="cost-table-scroll">
      <table className="cost-table">
        <caption>{caption}</caption>
        <thead>
          <tr>
            <td />
            <th scope="col">{t('On API keys')}</th>
            <th scope="col">{t('Covered by plans')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ key, name, paidUsd, planUsd }) => (
            <tr key={key ?? String(name)}>
              <th scope="row">{name}</th>
              <td>{costText(paidUsd)}</td>
              <td>{costText(planUsd)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** What the month cost so far, estimated, and the limit on what is billed. */
export function CostSection() {
  const costs = useApi<MonthlyCosts>('/api/costs', 60_000);
  if (!costs.data)
    return (
      <SectionState
        loading={costs.loading}
        error={costs.error}
        onRetry={costs.refresh}
        loadingText={t('Loading the cost of this month…')}
        emptyText={t('The cost of this month is not known yet.')}
        errorPrefix={t('Could not load the cost of this month')}
        ariaLabel={t('Cost this month')}
      />
    );
  return <Costs costs={costs.data} onSaved={costs.setData} />;
}

function Costs({ costs, onSaved }: { costs: MonthlyCosts; onSaved: (costs: MonthlyCosts) => void }) {
  const [error, setError] = useState<string | null>(null);
  const { paidUsd, planUsd, limitUsd, agents, projects, elsewhere, earlier, unpriced } = costs;
  const fields = useTypedFields(
    'settings/quota/cost-limit',
    { limitUsd: String(limitUsd ?? 0) },
    async ({ limitUsd: typed }) => {
      const next = Number(typed);
      setError(null);
      try {
        onSaved(
          await api<MonthlyCosts>('/api/costs/limit', 'PUT', {
            limitUsd: next === 0 ? null : Math.max(COST_LIMIT_MIN, Math.round(next * 100) / 100),
          }),
        );
        saySaved();
        return true;
      } catch (e) {
        setError(errorMessage(e));
        return false;
      }
    },
  );
  return (
    <TypedForm fields={fields} error={error}>
      <SettingsGroup
        title={t('Cost this month')}
        help={t(
          "Estimated from the agents' own logs and the list prices of the models. The bill of your provider may differ.",
        )}
      >
        <div className="cost-now">
          <p>
            <strong>{costText(paidUsd)}</strong>{' '}
            {limitUsd === null
              ? t('for work on API keys')
              : t('of {limit} for work on API keys', { limit: dollars(limitUsd) })}
          </p>
          {limitUsd !== null && (
            <QuotaMeterBar percent={(paidUsd / limitUsd) * 100} className="quota-gauge-bar" />
          )}
          {costs.reached && (
            <p className="banner banner-warn" role="status">
              {t(
                'The limit is reached. Work on API keys waits until {day}, or until you raise the limit. Agents signed in to a plan and your own models go on.',
                { day: dayName(costs.resetsAt) },
              )}
            </p>
          )}
          {planUsd > 0 && (
            <p className="muted">
              {t(
                'Your plans covered work worth about {cost}. You do not pay this, and it does not count toward the limit.',
                { cost: costText(planUsd) },
              )}
            </p>
          )}
          {unpriced.length > 0 && (
            <p className="muted">
              {t(
                'Not all work is counted, because it reports no tokens or its price is not known: {agents}. The limit does not see that part.',
                { agents: unpriced.map(formatAgentDisplayName).join(', ') },
              )}
            </p>
          )}
        </div>
        <NumberRow
          label={t('Monthly limit in US dollars')}
          summary={t(
            '0 for no limit. Work on API keys pauses once it is reached, and goes on by itself next month. The step at work is finished first, so the cost can end a little above it.',
          )}
          field={fields.field('limitUsd')}
          min={0}
          max={COST_LIMIT_MAX}
          whole={false}
        />
        {projects.length > 0 && (
          <Disclosure label={t('By project')}>
            <CostTable
              caption={monthName(costs.month)}
              rows={[
                ...projects.map((row) => ({
                  ...row,
                  key: row.projectId,
                  name: (
                    <>
                      <Link href={projectSettingsPath(row.projectId, 'usage')}>{row.name}</Link>
                      {row.limitUsd !== null && (
                        <span className={row.reached ? 'field-warn small' : 'muted small'}>
                          {row.reached
                            ? t('Limit of {limit} reached', { limit: dollars(row.limitUsd) })
                            : t('Limit {limit}', { limit: dollars(row.limitUsd) })}
                        </span>
                      )}
                    </>
                  ),
                })),
                ...(elsewhere.paidUsd + elsewhere.planUsd > 0
                  ? [{ ...elsewhere, key: 'elsewhere', name: t('Without a project') }]
                  : []),
              ]}
            />
            <p className="muted small">
              {t(
                'Without a project are the assistant, reviews, analyses, and projects that were removed. A project gets a limit of its own in its settings, under Usage.',
              )}
            </p>
          </Disclosure>
        )}
        {(agents.length > 0 || earlier.length > 0) && (
          <Disclosure label={t('By agent and month')}>
            {agents.length > 0 && (
              <CostTable
                caption={monthName(costs.month)}
                rows={agents.map((row) => ({ ...row, name: formatAgentDisplayName(row.agent) }))}
              />
            )}
            {earlier.length > 0 && (
              <CostTable
                caption={t('Earlier months')}
                rows={earlier.map((row) => ({ ...row, name: monthName(row.month) }))}
              />
            )}
          </Disclosure>
        )}
      </SettingsGroup>
    </TypedForm>
  );
}
