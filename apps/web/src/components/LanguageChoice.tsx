import { type Language, LANGUAGES } from '@emberline/protocol';
import { language, t } from '../i18n';
import { RadioGroup } from './ui/RadioGroup';

/** The interface's languages, each under its own name. Choosing one opens the page again in it. */
export function LanguageChoice({
  disabled = false,
  onChoose,
}: {
  disabled?: boolean;
  onChoose: (language: Language) => void;
}) {
  return (
    <RadioGroup className="segmented" chooseOnMove={false} aria-label={t('Language')}>
      {LANGUAGES.map(({ id, label }) => (
        <button
          key={id}
          type="button"
          role="radio"
          lang={id}
          aria-checked={language === id}
          className={language === id ? 'active' : ''}
          disabled={disabled}
          onClick={() => {
            if (language !== id) onChoose(id);
          }}
        >
          {label}
        </button>
      ))}
    </RadioGroup>
  );
}
