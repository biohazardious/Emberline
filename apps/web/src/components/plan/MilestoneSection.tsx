import type { AgentId, RoadmapItem, RoadmapMilestone, Run } from '@emberline/protocol';
import { ChevronRight } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import type { Plan } from '../../hooks/usePlan';
import { milestoneTitle } from '../../planFilter';
import { MoreMenu } from '../ui/MoreMenu';
import { EditMilestone } from './EditDialogs';
import { PlanItemRow } from './PlanItemRow';
import { t } from '../../i18n';

export function MilestoneSection({
  projectId,
  plan,
  milestone,
  items,
  runs,
  enabled,
  removable,
}: {
  projectId: string;
  plan: Plan;
  milestone: RoadmapMilestone;
  /** The items the filter leaves. */
  items: readonly RoadmapItem[];
  runs: ReadonlyMap<string, Run>;
  enabled: readonly AgentId[];
  removable: boolean;
}) {
  const name = milestoneTitle(milestone);
  const [open, setOpen] = useState(true);
  const [title, setTitle] = useState('');
  const [renaming, setRenaming] = useState(false);
  const total = milestone.items.length;
  const done = milestone.items.filter((i) => i.status === 'done').length;
  const left = milestone.items.filter((i) => i.status !== 'done' && !runs.has(i.ticketId ?? ''));
  const bodyId = `plan-milestone-${milestone.id}`;
  const busy = plan.busy !== undefined;

  const add = async (e: FormEvent) => {
    e.preventDefault();
    if (title.trim() && (await plan.addItem({ milestoneId: milestone.id, title: title.trim() })))
      setTitle('');
  };

  return (
    <section className="plan-milestone" aria-labelledby={`${bodyId}-title`}>
      <header className="plan-milestone-head">
        <h2 id={`${bodyId}-title`}>
          <button
            type="button"
            aria-expanded={open}
            aria-controls={open ? bodyId : undefined}
            onClick={() => setOpen(!open)}
          >
            <ChevronRight className={`icon${open ? ' plan-chevron-open' : ''}`} aria-hidden />
            {name}
          </button>
        </h2>
        {total > 0 && <progress className="plan-progress" value={done} max={total} aria-hidden="true" />}
        <span className="muted plan-milestone-count">
          {total > 0 ? t('{done} of {total} done', { done, total }) : t('Empty')}
        </span>
        {left.length > 0 && (
          <button
            type="button"
            className="btn btn-sm"
            disabled={busy}
            aria-label={t('Start {title}', { title: name })}
            onClick={() =>
              void plan.sendItems(
                milestone.id,
                left.map((i) => i.id),
                true,
              )
            }
          >
            {plan.busy === milestone.id ? t('Starting…') : t('Start milestone')}
          </button>
        )}
        {removable && (
          <MoreMenu
            compact
            ariaLabel={t('More for {title}', { title: name })}
            items={[
              {
                id: `plan-rename-${milestone.id}`,
                label: t('Rename milestone'),
                disabled: busy,
                onSelect: () => setRenaming(true),
              },
              {
                id: `plan-remove-${milestone.id}`,
                label: t('Remove milestone'),
                description: t('Its tasks move to another one'),
                danger: true,
                disabled: busy,
                onSelect: () => void plan.removeMilestone(milestone.id),
              },
            ]}
          />
        )}
      </header>
      {renaming && <EditMilestone plan={plan} milestone={milestone} onClose={() => setRenaming(false)} />}
      {open && (
        <div id={bodyId} className="plan-milestone-body">
          {milestone.description && <p className="muted">{milestone.description}</p>}
          {items.length > 0 && (
            <ul className="plan-items">
              {items.map((item) => (
                <PlanItemRow
                  key={item.id}
                  projectId={projectId}
                  plan={plan}
                  item={item}
                  run={item.ticketId ? runs.get(item.ticketId) : undefined}
                  enabled={enabled}
                />
              ))}
            </ul>
          )}
          <form className="plan-add" onSubmit={(e) => void add(e)}>
            <input
              className="input"
              aria-label={t('New task in {title}', { title: name })}
              placeholder={t('Add a task')}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
            {title.trim() && (
              <button type="submit" className="btn btn-sm" disabled={busy}>
                {t('Add')}
              </button>
            )}
          </form>
        </div>
      )}
    </section>
  );
}
