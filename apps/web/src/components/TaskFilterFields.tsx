import { ListFilter } from 'lucide-react';
import { useMemo, useState } from 'react';
import { t } from '../i18n';
import { filterOptions, NO_FILTER, type TaskFacts, type TaskFilter } from '../taskFilter';
import { SearchInput } from './ui/SearchInput';
import { Select } from './ui/Select';
import './task-filter.css';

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
  const fields = [
    { name: 'status', any: t('Any status'), label: t('Filter by status') },
    { name: 'persona', any: t('Any persona'), label: t('Filter by persona') },
    { name: 'priority', any: t('Any priority'), label: t('Filter by priority') },
  ] as const;
  const chosen = fields.filter(({ name }) => filter[name]).length;
  // What is chosen always shows.
  const [open, setOpen] = useState(false);
  const shown = open || chosen > 0;
  return (
    <>
      <SearchInput
        id={id}
        className="task-filter-search"
        ariaLabel={searchLabel}
        placeholder={t('Search tasks')}
        value={filter.query}
        onChange={(query) => onChange({ ...filter, query })}
      />
      <button
        type="button"
        className="btn btn-sm task-filter-toggle"
        aria-expanded={shown}
        aria-controls={`${id}-choices`}
        onClick={() => {
          // Closed, the choices would still narrow the list without saying so.
          if (shown && chosen > 0) onChange({ ...NO_FILTER, query: filter.query });
          setOpen(!shown);
        }}
      >
        <ListFilter className="icon" aria-hidden /> {t('Filter')}
      </button>
      <div id={`${id}-choices`} className="task-filter-choices" hidden={!shown}>
        {fields.map(({ name, any, label }) => (
          <Select
            key={name}
            className={`input${filter[name] ? ' task-filter-chosen' : ''}`}
            aria-label={label}
            value={filter[name]}
            onChange={(chosen) => onChange({ ...filter, [name]: chosen })}
          >
            <option value="">{any}</option>
            {options[name].map(({ value, label: text }) => (
              <option key={value} value={value}>
                {text}
              </option>
            ))}
          </Select>
        ))}
        {chosen > 0 && (
          <button type="button" className="link-btn" onClick={() => onChange(NO_FILTER)}>
            {t('Clear filter')}
          </button>
        )}
      </div>
    </>
  );
}
