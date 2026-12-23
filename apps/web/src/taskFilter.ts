import { RUN_STATUS_KINDS, RUN_STATUS_LABELS, type RunStatusKind } from '@emberline/protocol';
import { personaMeta } from './components/PersonaBadge';
import { fold, t } from './i18n';

export const PRIORITY_LABELS = [t('Low'), t('Normal'), t('High'), t('Urgent')] as const;

/** What a task can be filtered by: the status of its run, or where it is without one. */
export type TaskStatusKey = 'off_board' | 'not_started' | 'in_progress' | 'blocked' | RunStatusKind;

export const TASK_STATUS_LABELS: Readonly<Record<TaskStatusKey, string>> = {
  off_board: t('Not on the board'),
  not_started: t('To do'),
  in_progress: t('In progress'),
  blocked: t('Blocked'),
  needs_you: t(RUN_STATUS_LABELS.needs_you),
  ready: t(RUN_STATUS_LABELS.ready),
  working: t(RUN_STATUS_LABELS.working),
  waiting: t(RUN_STATUS_LABELS.waiting),
  done: t(RUN_STATUS_LABELS.done),
};

const STATUS_ORDER: readonly TaskStatusKey[] = [
  'off_board',
  'not_started',
  'blocked',
  'in_progress',
  ...RUN_STATUS_KINDS,
];

/** The search words and one choice of each kind; an empty text means any. */
export interface TaskFilter {
  query: string;
  status: string;
  persona: string;
  priority: string;
}

export const NO_FILTER: TaskFilter = { query: '', status: '', persona: '', priority: '' };

export function isFiltering(filter: TaskFilter): boolean {
  return Boolean(filter.query.trim() || filter.status || filter.persona || filter.priority);
}

/** What the filter knows of one task. */
export interface TaskFacts {
  /** Where the search looks. */
  text: string;
  statuses: readonly TaskStatusKey[];
  persona: string;
  priority: number;
}

export function matchesFilter(facts: TaskFacts, filter: TaskFilter): boolean {
  if (filter.status && !facts.statuses.some((status) => status === filter.status)) return false;
  if (filter.persona && facts.persona !== filter.persona) return false;
  if (filter.priority && String(facts.priority) !== filter.priority) return false;
  const words = fold(filter.query).split(/\s+/).filter(Boolean);
  const text = words.length > 0 ? fold(facts.text) : '';
  return words.every((word) => text.includes(word));
}

export interface FilterOption {
  value: string;
  label: string;
}

/** The choices that lead to a task, and the chosen ones even when nothing has them any more. */
export function filterOptions(
  tasks: readonly TaskFacts[],
  filter: TaskFilter,
): Record<'status' | 'persona' | 'priority', FilterOption[]> {
  const statuses = new Set<string>([filter.status, ...tasks.flatMap((task) => task.statuses)]);
  const personas = new Set([filter.persona, ...tasks.map((task) => task.persona)]);
  const priorities = new Set([filter.priority, ...tasks.map((task) => String(task.priority))]);
  return {
    status: STATUS_ORDER.filter((key) => statuses.has(key)).map((key) => ({
      value: key,
      label: TASK_STATUS_LABELS[key],
    })),
    persona: [...personas]
      .filter(Boolean)
      .map((id) => ({ value: id, label: personaMeta(id).label }))
      .sort((a, b) => a.label.localeCompare(b.label)),
    priority: PRIORITY_LABELS.map((label, value) => ({ value: String(value), label }))
      .filter(({ value }) => priorities.has(value))
      .reverse(),
  };
}
