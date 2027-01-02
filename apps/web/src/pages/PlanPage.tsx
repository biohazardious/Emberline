import { OTHER_TASKS_MILESTONE, type Run } from '@emberline/protocol';
import { type FormEvent, useMemo, useState } from 'react';
import { Link } from 'wouter';
import { Ideas } from '../components/plan/Ideas';
import { MilestoneSection } from '../components/plan/MilestoneSection';
import { SectionState } from '../components/SectionState';
import { TaskFilterFields } from '../components/TaskFilterFields';
import { MoreMenu } from '../components/ui/MoreMenu';
import { PageHeader } from '../components/ui/PageHeader';
import { useRuns } from '../hooks/liveData';
import { useFactorySettings } from '../hooks/useFactorySettings';
import { type Plan, usePlan } from '../hooks/usePlan';
import { filterPlan, planItemFacts } from '../planFilter';
import { runPath } from '../projectPaths';
import { isFiltering, NO_FILTER } from '../taskFilter';
import '../components/plan/plan.css';
import { Select } from '../components/ui/Select';
import { t } from '../i18n';

const NEW_MILESTONE = 'new';

/** Where a project's tasks come from: milestones with their tasks, and ideas for more. */
export function PlanPage({ projectId }: { projectId: string }) {
  const plan = usePlan(projectId);
  const { runs } = useRuns();
  const enabled = useFactorySettings().data?.enabledProviders ?? ['claude'];
  const [filter, setFilter] = useState(NO_FILTER);
  const latestRun = useMemo(() => {
    const map = new Map<string, Run>();
    // Runs arrive newest first.
    for (const run of runs ?? []) if (run.ticketId && !map.has(run.ticketId)) map.set(run.ticketId, run);
    return map;
  }, [runs]);
  const facts = useMemo(
    () =>
      (plan.plan?.milestones ?? []).flatMap((milestone) =>
        milestone.items.map((item) => planItemFacts(item, milestone, latestRun.get(item.ticketId ?? ''))),
      ),
    [plan.plan, latestRun],
  );

  if (!plan.plan) {
    return (
      <SectionState
        loading={!plan.loadError}
        error={plan.loadError}
        onRetry={plan.retry}
        loadingText={t('Loading the plan…')}
        errorPrefix={t('Could not load the plan')}
      />
    );
  }
  const { milestones, totalItems, completedItems } = plan.plan;
  const shown = filterPlan(milestones, latestRun, filter);

  return (
    <div className="plan-page">
      <PageHeader
        title={t('Plan')}
        actions={
          <MoreMenu
            label={t('Write the plan')}
            ariaLabel={t('Write the plan')}
            items={[
              {
                id: 'plan-from-project',
                label: t('From PROJECT.md'),
                description: t('At once, a general example: the code is not read'),
                disabled: plan.busy !== undefined,
                onSelect: () => void plan.generate('instant'),
              },
              {
                id: 'plan-from-agent',
                label: plan.planning ? t('An agent is working on it') : t('With an agent'),
                description: t('Reads the code first; takes a few minutes'),
                disabled: plan.busy !== undefined || plan.planning,
                onSelect: () => void plan.generate('agent'),
              },
            ]}
          />
        }
      >
        <div className="board-bar">
          {totalItems > 0 && (
            <TaskFilterFields
              id="plan-search"
              searchLabel={t('Plan search')}
              tasks={facts}
              filter={filter}
              onChange={setFilter}
            />
          )}
          <span className="muted board-total">
            {t('{completedItems} of {totalItems} done', { completedItems, totalItems })}
          </span>
        </div>
      </PageHeader>

      {plan.planningRun && (
        <p className="plan-notice" role="status">
          {plan.planningRun.title?.includes('[Brainstorm]')
            ? t('An agent is looking for ideas. ')
            : t('An agent is writing the plan. ')}
          <Link href={runPath(plan.planningRun.id)}>{t('Open its run')}</Link>
        </p>
      )}
      {(plan.notice || plan.error) && (
        <div className="said">
          {plan.notice && (
            <p className="plan-notice" role="status">
              {plan.notice}
            </p>
          )}
          {plan.error && (
            <div className="banner banner-error" role="alert">
              {plan.error}
            </div>
          )}
        </div>
      )}

      <AddToPlan plan={plan} />

      {isFiltering(filter) && shown.length === 0 && (
        <p className="muted">{t('Nothing in the plan matches.')}</p>
      )}
      {milestones.length === 0 && (
        <p className="muted plan-empty">
          {t(
            'Nothing is planned yet. Add a task or a milestone above, or let Emberline write the plan with "Write the plan".',
          )}
        </p>
      )}
      {shown.map(({ milestone, items }) => (
        <MilestoneSection
          key={milestone.id}
          projectId={projectId}
          plan={plan}
          milestone={milestone}
          items={items}
          runs={latestRun}
          enabled={enabled}
          removable={milestone.id !== OTHER_TASKS_MILESTONE}
        />
      ))}

      <Ideas plan={plan} enabled={enabled} />
    </div>
  );
}

/** A task whose milestone Emberline picks, or a new milestone. */
function AddToPlan({ plan }: { plan: Plan }) {
  const [text, setText] = useState('');
  const [what, setWhat] = useState('auto');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const title = text.trim();
    if (!title) return;
    const added = await (what === NEW_MILESTONE
      ? plan.addMilestone(title)
      : plan.addItem({ milestoneId: 'auto', title }));
    if (!added) return;
    setText('');
    setWhat('auto');
  };
  return (
    <form className="plan-add-any" onSubmit={(e) => void submit(e)}>
      <Select
        className="input"
        aria-label={t('What to add')}
        value={what}
        onChange={(chosen) => setWhat(chosen)}
      >
        <option value="auto">{t('Task')}</option>
        <option value={NEW_MILESTONE}>{t('Milestone')}</option>
      </Select>
      <input
        id="plan-add"
        className="input"
        aria-label={what === NEW_MILESTONE ? t('New milestone') : t('New task')}
        placeholder={
          what === NEW_MILESTONE
            ? t('Name the milestone')
            : t('Add a task; it goes to the milestone you are on')
        }
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <button type="submit" className="btn btn-sm" disabled={plan.busy !== undefined || !text.trim()}>
        {t('Add')}
      </button>
    </form>
  );
}
