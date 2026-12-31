import { t } from '../../i18n';
import { Disclosure } from '../ui/Disclosure';

/** All that the agent will be told, to be read before anything starts. */
export function Instructions({ text }: { text: string }) {
  if (!text.trim()) return null;
  return (
    <Disclosure label={t('Full instructions')} className="plan-instructions">
      <p className="plan-instructions-text">{text}</p>
    </Disclosure>
  );
}
