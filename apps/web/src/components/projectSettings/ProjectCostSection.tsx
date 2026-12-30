import { COST_LIMIT_MAX, COST_LIMIT_MIN, type Project, type ProjectCosts } from '@emberline/protocol';
import { useState } from 'react';
import { api, errorMessage } from '../../api';
import { useApi } from '../../hooks/useApi';
import { dateLocale, t } from '../../i18n';
import { costText, dollars } from '../../money';
import { saySaved } from '../../savedNotice';
import { QuotaMeterBar } from '../quota/QuotaUsageDetails';
import { NumberRow, SettingsGroup, TypedForm, useTypedFields } from '../settings/fields';

const urlOf = (project: Project) => `/api/projects/${project.id}/costs`;

/** What the project cost this month, estimated, and the limit it has beside the general one. */
export function ProjectCostSection({ project }: { project: Project }) {
  const costs = useApi<ProjectCosts>(urlOf(project), 60_000);
  if (costs.data) return <Costs project={project} costs={costs.data} onSaved={costs.setData} />;
  return costs.error ? (
    <p className="form-error" role="alert">
      {errorMessage(costs.error)}
    </p>
  ) : null;
}

function Costs({
  project,
  costs: { paidUsd, planUsd, limitUsd, reached, resetsAt },
  onSaved,
}: {
  project: Project;
  costs: ProjectCosts;
  onSaved: (costs: ProjectCosts) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const fields = useTypedFields(
    `project/${project.id}/usage/cost-limit`,
    { limitUsd: String(limitUsd ?? 0) },
    async ({ limitUsd: typed }) => {
      const next = Number(typed);
      setError(null);
      try {
        onSaved(
          await api<ProjectCosts>(`${urlOf(project)}/limit`, 'PUT', {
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
        title={t('Cost of this project this month')}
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
          {reached && (
            <p className="banner banner-warn" role="status">
              {t(
                'A cost limit is reached. Work on API keys in this project waits until {day}, or until you raise the limit.',
                { day: new Date(resetsAt).toLocaleDateString(dateLocale, { day: 'numeric', month: 'long' }) },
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
        </div>
        <NumberRow
          label={t('Monthly limit of this project in US dollars')}
          summary={t('0 for no limit of its own, and the limit for all projects counts as well.')}
          field={fields.field('limitUsd')}
          min={0}
          max={COST_LIMIT_MAX}
          whole={false}
        />
      </SettingsGroup>
    </TypedForm>
  );
}
