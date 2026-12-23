import { type AgentPersona, personaBase } from '@emberline/protocol';
import { t } from '../../../i18n';
import { personaMeta } from '../../PersonaBadge';

/** A persona's short name on the colour of the work it does; its full name stands beside it. */
export function PersonaMark({ id }: { id: AgentPersona }) {
  return (
    <span className={`persona-mark persona-mark-${personaBase(id)}`} aria-hidden="true">
      {personaMeta(id).shortLabel}
    </span>
  );
}

/** How strong a model is, or should be, as five bars. */
export function StrengthBars({ strength }: { strength: number }) {
  const label = t('Strength {strength} of 5', { strength });
  return (
    <span className="persona-strength" role="img" aria-label={label} title={label}>
      {[1, 2, 3, 4, 5].map((n) => (
        <span key={n} className={n <= strength ? 'on' : undefined} />
      ))}
    </span>
  );
}
