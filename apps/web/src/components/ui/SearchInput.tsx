import { Search, X } from 'lucide-react';
import { language, t } from '../../i18n';

export function SearchInput({
  id,
  value,
  onChange,
  placeholder,
  ariaLabel,
  className,
  hint,
  onEnter,
}: {
  id?: string;
  value: string;
  onChange: (next: string) => void;
  placeholder: string;
  ariaLabel: string;
  className?: string;
  /** The keys that lead here, shown while the field is empty. */
  hint?: string;
  onEnter?: () => void;
}) {
  return (
    <div className={`search-field${className ? ` ${className}` : ''}`}>
      <Search className="icon search-field-icon" aria-hidden />
      <input
        id={id}
        type="search"
        className="input search-field-input"
        aria-label={ariaLabel}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && onEnter) {
            e.preventDefault();
            onEnter();
          }
          if (e.key === 'Escape' && value) {
            e.preventDefault();
            e.stopPropagation();
            onChange('');
          }
        }}
      />
      {hint && value.length === 0 && (
        <kbd className="search-field-hint wide-only" aria-hidden="true">
          {hint}
        </kbd>
      )}
      {value.length > 0 && (
        <button
          type="button"
          className="icon-btn search-field-clear"
          aria-label={t('Clear {ariaLabel}', { ariaLabel: ariaLabel.toLocaleLowerCase(language) })}
          onClick={() => onChange('')}
        >
          <X className="icon" aria-hidden />
        </button>
      )}
    </div>
  );
}
