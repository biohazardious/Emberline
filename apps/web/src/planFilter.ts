import type { RoadmapCategory, RoadmapItem, RoadmapItemStatus, RoadmapMilestone } from '@emberline/protocol';
import { PRIORITY_LABELS } from './boardFilter';
import { PERSONA_BY_ID } from './components/PersonaBadge';
import { fold, t } from './i18n';

export const PLAN_STATUS_LABELS: Record<RoadmapItemStatus, string> = {
  idea: t('Idea'),
  planned: t('To do'),
  in_progress: t('In progress'),
  done: t('Done'),
};

export const CATEGORY_LABELS: Record<RoadmapCategory, string> = {
  feature: t('Feature'),
  ui_ux: t('UI and UX'),
  architecture: t('Architecture'),
  performance: t('Performance'),
  qa_security: t('QA and security'),
};

function searchable(item: RoadmapItem, milestone: RoadmapMilestone): string {
  const words = [
    item.title,
    item.description,
    item.ticketKey ?? '',
    PLAN_STATUS_LABELS[item.status],
    CATEGORY_LABELS[item.category],
    PERSONA_BY_ID[item.persona].label,
    PRIORITY_LABELS[item.priority],
    milestone.code,
    milestone.title,
  ];
  return fold(words.join(' '));
}

/** The milestones with the items that hold every word of `query`; without words, all of them. */
export function filterPlan(
  milestones: readonly RoadmapMilestone[],
  query: string,
): { milestone: RoadmapMilestone; items: RoadmapItem[] }[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return milestones.map((milestone) => ({ milestone, items: milestone.items }));
  return milestones
    .map((milestone) => ({
      milestone,
      items: milestone.items.filter((item) => {
        const text = searchable(item, milestone);
        return words.every((word) => text.includes(word));
      }),
    }))
    .filter(({ items }) => items.length > 0);
}
