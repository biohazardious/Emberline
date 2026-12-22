import { Search, X } from 'lucide-react';
import { language, t } from '../../i18n';

export function SearchInput({
  id,
  value,
  onChange,
  placeholder,
  ariaLabel,
  className,
}: {
  id?: string;
  value: string;
  onChange: (next: string) => void;
  placeholder: string;
  ariaLabel: string;
  className?: string;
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
          if (e.key === 'Escape' && value) {
            e.preventDefault();
            e.stopPropagation();
            onChange('');
          }
        }}
      />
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
