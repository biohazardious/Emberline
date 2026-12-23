import type { AgentPersona } from '@emberline/protocol';
import { personaList } from '../../PersonaBadge';
import { t } from '../../../i18n';

/** Who may use a tool or skill, said in one line. An empty list means everyone. */
export function accessText(personas: readonly AgentPersona[]): string {
  if (personas.length === 0) return t('Every persona');
  const names = personaList()
    .filter((p) => personas.includes(p.id))
    .map((p) => p.label);
  const [first, second] = names;
  if (names.length === 2 && first && second) return t('{first} and {second}', { first, second });
  // Only deleted personas are left on the list: an empty list would open it to everyone.
  if (names.length === 0) return t('Nobody');
  return names.length < 2 ? names.join('') : t('{count} personas', { count: names.length });
}

/** One field for who may use a tool or skill: it says the answer and opens to change it. */
export function AccessField({
  name,
  personas,
  onChange,
}: {
  name: string;
  personas: AgentPersona[];
  onChange: (next: AgentPersona[]) => void;
}) {
  const everyone = personas.length === 0;
  const toggle = (id: AgentPersona) =>
    onChange(personas.includes(id) ? personas.filter((p) => p !== id) : [...personas, id]);
  return (
    <details className="settings-access">
      <summary>{t('Access: {accessText}', { accessText: accessText(personas) })}</summary>
      <fieldset>
        <legend className="sr-only">{t('Who may use {name}', { name })}</legend>
        <label>
          <input type="checkbox" checked={everyone} disabled={everyone} onChange={() => onChange([])} />
          {t('Every persona')}
        </label>
        {personaList().map((p) => (
          <label key={p.id}>
            <input type="checkbox" checked={personas.includes(p.id)} onChange={() => toggle(p.id)} />
            {p.label}
          </label>
        ))}
      </fieldset>
    </details>
  );
}
