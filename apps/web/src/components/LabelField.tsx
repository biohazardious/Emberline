import { labelKey, TICKET_LABEL_LENGTH_MAX, TICKET_LABELS_MAX, uniqueLabels } from '@emberline/protocol';
import { Plus, X } from 'lucide-react';
import { useState } from 'react';
import { fold, t } from '../i18n';
import './label-field.css';

/** So many labels of the project are offered at once; typing finds the others. */
const OFFERED_MAX = 8;

/** The labels of a task: each with an X, a field for a new one, and those the project has already. */
export function LabelField({
  id,
  labels,
  known,
  onChange,
}: {
  id: string;
  labels: readonly string[];
  /** The labels in use on the board. */
  known: readonly string[];
  onChange: (labels: string[]) => void;
}) {
  const [typed, setTyped] = useState('');
  const full = labels.length >= TICKET_LABELS_MAX;
  const has = (label: string) => labels.some((l) => labelKey(l) === labelKey(label));
  const offered = full
    ? []
    : known.filter((label) => !has(label) && fold(label).includes(fold(typed.trim()))).slice(0, OFFERED_MAX);

  /** Commas separate several, also when they are pasted. */
  const add = (text: string) => {
    setTyped('');
    const wanted = text
      .split(',')
      .map((label) => label.replace(/\s+/g, ' ').trim().slice(0, TICKET_LABEL_LENGTH_MAX).trim())
      .filter(Boolean);
    const next = uniqueLabels([...labels, ...wanted], [...labels, ...known]).slice(0, TICKET_LABELS_MAX);
    if (next.length > labels.length) onChange(next);
  };

  return (
    <div className="label-field">
      <label className="drawer-label" htmlFor={id}>
        {t('Labels')}
      </label>
      {labels.length > 0 && (
        <ul className="label-list">
          {labels.map((label) => (
            <li key={label} className="badge label-chip">
              <span className="label-chip-text">{label}</span>
              <button
                type="button"
                className="label-remove"
                aria-label={t('Remove label {label}', { label })}
                onClick={() => onChange(labels.filter((l) => l !== label))}
              >
                <X className="icon" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      <input
        id={id}
        className="input"
        autoComplete="off"
        enterKeyHint="done"
        placeholder={
          full
            ? t('A task can have up to {max} labels.', { max: TICKET_LABELS_MAX })
            : t('Type a label and press Enter')
        }
        disabled={full}
        value={typed}
        onChange={(e) => (e.target.value.includes(',') ? add(e.target.value) : setTyped(e.target.value))}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.ctrlKey || e.metaKey || e.nativeEvent.isComposing) return;
          // In New task, Enter would start the task.
          e.preventDefault();
          add(typed);
        }}
        // What is typed counts, also without Enter.
        onBlur={() => typed.trim() && add(typed)}
      />
      {offered.length > 0 && (
        <div className="label-offers" role="group" aria-label={t('Labels of this project')}>
          {offered.map((label) => (
            <button
              key={label}
              type="button"
              className="label-offer"
              // The field keeps the focus, or leaving it would add the half-typed word too.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => add(label)}
            >
              <Plus className="icon" aria-hidden />
              {label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
