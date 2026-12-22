import type { RoadmapCategory, RoadmapItem, RoadmapItemStatus, RoadmapMilestone } from '@emberline/protocol';
import { PRIORITY_LABELS } from './boardFilter';
import { PERSONA_BY_ID } from './components/PersonaBadge';

export const PLAN_STATUS_LABELS: Record<RoadmapItemStatus, string> = {
  idea: 'Idea',
  planned: 'To do',
  in_progress: 'In progress',
  done: 'Done',
};

export const CATEGORY_LABELS: Record<RoadmapCategory, string> = {
  feature: 'Feature',
  ui_ux: 'UI and UX',
  architecture: 'Architecture',
  performance: 'Performance',
  qa_security: 'QA and security',
};

function searchable(item: RoadmapItem, milestone: RoadmapMilestone): string {
  return [
    item.title,
    item.description,
    item.ticketKey ?? '',
    PLAN_STATUS_LABELS[item.status],
    CATEGORY_LABELS[item.category],
    PERSONA_BY_ID[item.persona].label,
    PRIORITY_LABELS[item.priority],
    milestone.code,
    milestone.title,
  ]
    .join(' ')
    .toLowerCase();
}

/** The milestones with the items that hold every word of `query`; without words, all of them. */
export function filterPlan(
  milestones: readonly RoadmapMilestone[],
  query: string,
): { milestone: RoadmapMilestone; items: RoadmapItem[] }[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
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
