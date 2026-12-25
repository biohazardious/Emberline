import {
  OTHER_TASKS_MILESTONE,
  type RoadmapCategory,
  type RoadmapItem,
  type RoadmapMilestone,
  type Run,
} from '@emberline/protocol';
import { t } from './i18n';
import {
  isFiltering,
  matchesFilter,
  type TaskFacts,
  type TaskFilter,
  type TaskStatusKey,
} from './taskFilter';

export const CATEGORY_LABELS: Record<RoadmapCategory, string> = {
  feature: t('Feature'),
  ui_ux: t('UI and UX'),
  architecture: t('Architecture'),
  performance: t('Performance'),
  qa_security: t('QA and security'),
};

/** The rest group is Emberline's own, so its name follows the language. */
export const milestoneTitle = (milestone: RoadmapMilestone): string =>
  milestone.id === OTHER_TASKS_MILESTONE ? t('Tasks without a milestone') : milestone.title;

/** The one status a row shows; an item without a task is in the plan only. */
export function planItemStatus(item: RoadmapItem, run: Run | undefined): TaskStatusKey {
  if (item.status === 'done') return 'done';
  if (run) return run.status.kind;
  if (item.status === 'in_progress') return 'in_progress';
  return item.ticketId ? 'not_started' : 'off_board';
}

export function planItemFacts(
  item: RoadmapItem,
  milestone: RoadmapMilestone,
  run: Run | undefined,
): TaskFacts {
  return {
    text: [
      item.title,
      item.description,
      item.ticketKey ?? '',
      CATEGORY_LABELS[item.category],
      milestone.code,
      milestoneTitle(milestone),
    ].join(' '),
    statuses: [planItemStatus(item, run)],
    persona: item.persona,
    priority: item.priority,
  };
}

/** The milestones with the items the filter leaves; without a filter, all of them. */
export function filterPlan(
  milestones: readonly RoadmapMilestone[],
  latestRunByTicket: ReadonlyMap<string, Run>,
  filter: TaskFilter,
): { milestone: RoadmapMilestone; items: RoadmapItem[] }[] {
  if (!isFiltering(filter)) return milestones.map((milestone) => ({ milestone, items: milestone.items }));
  return milestones
    .map((milestone) => ({
      milestone,
      items: milestone.items.filter((item) =>
        matchesFilter(planItemFacts(item, milestone, latestRunByTicket.get(item.ticketId ?? '')), filter),
      ),
    }))
    .filter(({ items }) => items.length > 0);
}
