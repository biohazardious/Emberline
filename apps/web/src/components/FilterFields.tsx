import { ListFilter } from 'lucide-react';
import { useState } from 'react';
import { t } from '../i18n';
import { SearchInput } from './ui/SearchInput';
import { Select } from './ui/Select';
import './task-filter.css';

/** The search and one choice of each kind; an empty text means any. */
type Filter<K extends string> = { query: string } & Record<K, string>;

export interface FilterField<K extends string> {
  name: K;
  /** What the field says while nothing is chosen. */
  any: string;
  label: string;
  options: readonly { value: string; label: string }[];
  /** Said in the list while there is nothing to choose. */
  empty?: string;
}

/** A search field, and behind a button the choices that narrow the list below. */
export function FilterFields<K extends string>({
  id,
  searchLabel,
  placeholder,
  fields,
  filter,
  onChange,
}: {
  id: string;
  searchLabel: string;
  placeholder: string;
  fields: readonly FilterField<K>[];
  filter: Filter<K>;
  onChange: (next: Filter<K>) => void;
}) {
  const chosen = fields.filter(({ name }) => filter[name]).length;
  // What is chosen always shows.
  const [open, setOpen] = useState(false);
  const shown = open || chosen > 0;
  const choose = (choices: Partial<Record<K, string>>) => onChange({ ...filter, ...choices });
  const none = () => Object.fromEntries(fields.map(({ name }) => [name, ''])) as Record<K, string>;
  return (
    <>
      <SearchInput
        id={id}
        className="task-filter-search"
        ariaLabel={searchLabel}
        placeholder={placeholder}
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
          if (shown && chosen > 0) choose(none());
          setOpen(!shown);
        }}
      >
        <ListFilter className="icon" aria-hidden /> {t('Filter')}
      </button>
      <div id={`${id}-choices`} className="task-filter-choices" hidden={!shown}>
        {fields.map(({ name, any, label, options, empty }) => (
          <Select
            key={name}
            className={`input${filter[name] ? ' task-filter-chosen' : ''}`}
            aria-label={label}
            value={filter[name]}
            onChange={(value) => choose({ [name]: value } as Partial<Record<K, string>>)}
          >
            <option value="">{any}</option>
            {options.map(({ value, label: text }) => (
              <option key={value} value={value}>
                {text}
              </option>
            ))}
            {empty && options.length === 0 && (
              <option value="empty" disabled>
                {empty}
              </option>
            )}
          </Select>
        ))}
        {chosen > 0 && (
          <button type="button" className="link-btn" onClick={() => onChange({ ...none(), query: '' })}>
            {t('Clear filter')}
          </button>
        )}
      </div>
    </>
  );
}
