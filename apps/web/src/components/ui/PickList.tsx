import { X } from 'lucide-react';
import { t } from '../../i18n';
import { Select } from './Select';
import './PickList.css';

interface Choice {
  id: string;
  label: string;
}

/** Several of a list, each added from a select and taken off with its own button. */
export function PickList({
  id,
  label,
  prompt,
  choices,
  chosen,
  onChange,
  disabled,
}: {
  id: string;
  label: string;
  /** What the select says while nothing is being added. */
  prompt: string;
  choices: readonly Choice[];
  chosen: readonly string[];
  onChange: (ids: string[]) => void;
  disabled?: boolean;
}) {
  const left = choices.filter((choice) => !chosen.includes(choice.id));
  return (
    <div className="field pick-list">
      <label htmlFor={id}>{label}</label>
      {chosen.length > 0 && (
        <ul>
          {chosen.map((one) => {
            const name = choices.find((choice) => choice.id === one)?.label ?? one;
            return (
              <li key={one}>
                <span>{name}</span>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={t('Remove {name}', { name })}
                  disabled={disabled}
                  onClick={() => onChange(chosen.filter((other) => other !== one))}
                >
                  <X size={16} aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {left.length > 0 && (
        <Select
          id={id}
          className="input"
          value=""
          disabled={disabled}
          onChange={(next) => next && onChange([...chosen, next])}
        >
          <option value="" data-prompt>
            {prompt}
          </option>
          {left.map((choice) => (
            <option key={choice.id} value={choice.id}>
              {choice.label}
            </option>
          ))}
        </Select>
      )}
    </div>
  );
}
