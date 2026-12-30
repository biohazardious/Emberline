import { useMemo } from 'react';
import { t } from '../i18n';
import { filterOptions, type TaskFacts, type TaskFilter } from '../taskFilter';
import { FilterFields } from './FilterFields';

/** The search and the choices that narrow the tasks of the board or the plan. */
export function TaskFilterFields({
  id,
  searchLabel,
  tasks,
  filter,
  onChange,
}: {
  id: string;
  searchLabel: string;
  tasks: readonly TaskFacts[];
  filter: TaskFilter;
  onChange: (next: TaskFilter) => void;
}) {
  const options = useMemo(() => filterOptions(tasks, filter), [tasks, filter]);
  return (
    <FilterFields<'status' | 'persona' | 'priority' | 'label'>
      id={id}
      searchLabel={searchLabel}
      placeholder={t('Search tasks')}
      fields={[
        { name: 'status', any: t('Any status'), label: t('Filter by status'), options: options.status },
        { name: 'persona', any: t('Any persona'), label: t('Filter by persona'), options: options.persona },
        {
          name: 'priority',
          any: t('Any priority'),
          label: t('Filter by priority'),
          options: options.priority,
        },
        // Without a label anywhere there is nothing to choose.
        ...(options.label.length > 0
          ? [
              {
                name: 'label' as const,
                any: t('Any label'),
                label: t('Filter by label'),
                options: options.label,
              },
            ]
          : []),
      ]}
      filter={filter}
      onChange={onChange}
    />
  );
}
