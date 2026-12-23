import {
  activePersonas,
  type AgentPersona,
  allPersonas,
  BUILTIN_PERSONAS,
  findPersona,
  type Persona,
} from '@emberline/protocol';
import { t } from '../i18n';

export interface PersonaMeta {
  id: AgentPersona;
  label: string;
  shortLabel: string;
  hint: string;
}

/** The predefined personas in the language of the interface; an edited text shows as it was written. */
const PREDEFINED: readonly PersonaMeta[] = [
  {
    id: 'coder',
    label: t('Coder'),
    shortLabel: 'DEV',
    hint: t('Implements features and fixes bugs with tests'),
  },
  {
    id: 'product_owner',
    label: t('Product Owner'),
    shortLabel: 'PO',
    hint: t('Refines PROJECT.md, user stories, and acceptance criteria'),
  },
  {
    id: 'architect',
    label: t('Architect'),
    shortLabel: 'ARCH',
    hint: t('Designs module boundaries, contracts, and repo structure'),
  },
  {
    id: 'ui_ux',
    label: 'UI/UX',
    shortLabel: 'UI/UX',
    hint: t('Polishes layout, design system, accessibility, and interactions'),
  },
  {
    id: 'dba',
    label: 'DBA',
    shortLabel: 'DBA',
    hint: t('Designs schemas, migrations, indexes, and queries'),
  },
  {
    id: 'qa',
    label: 'QA',
    shortLabel: 'QA',
    hint: t('Writes unit/integration/E2E tests and verifies edge cases'),
  },
  {
    id: 'security',
    label: t('Security'),
    shortLabel: 'SEC',
    hint: t('Audits auth, input validation, permissions, and secrets'),
  },
];

const PREDEFINED_BY_ID = new Map(PREDEFINED.map((p) => [p.id, p]));

function metaOf(persona: Persona): PersonaMeta {
  const { id, label, shortLabel, hint } = persona;
  const shipped = persona.builtIn ? BUILTIN_PERSONAS[persona.basedOn] : undefined;
  const translated = PREDEFINED_BY_ID.get(id);
  return {
    id,
    label: translated && label === shipped?.label ? translated.label : label,
    shortLabel,
    hint: translated && hint === shipped?.hint ? translated.hint : hint,
  };
}

/** The personas new work can be given to, as people read them. */
export const personaList = (): PersonaMeta[] => activePersonas().map(metaOf);

/** Deleted personas, for the place that brings them back. */
export const deletedPersonas = (): PersonaMeta[] =>
  allPersonas()
    .filter((p) => p.removed)
    .map(metaOf);

/** One persona as people read it, a deleted one too; an id nobody knows shows as itself. */
export function personaMeta(id: AgentPersona): PersonaMeta {
  const persona = findPersona(id);
  return persona ? metaOf(persona) : { id, label: id, shortLabel: id.slice(0, 4).toUpperCase(), hint: '' };
}

export function PersonaBadge({
  persona,
  showFull = false,
}: {
  persona: AgentPersona | undefined;
  showFull?: boolean;
}) {
  const meta = personaMeta(persona ?? 'coder');
  return (
    <span className={`badge persona-badge persona-${meta.id} mono`} title={meta.hint}>
      {showFull ? meta.label : meta.shortLabel}
    </span>
  );
}

export function PersonaPicker({
  value,
  onChange,
  compact = false,
}: {
  value: AgentPersona;
  onChange: (persona: AgentPersona) => void;
  compact?: boolean;
}) {
  return (
    <div className="segmented segmented-wrap" role="radiogroup" aria-label={t('Agent Persona')}>
      {personaList().map((p) => (
        <button
          key={p.id}
          type="button"
          role="radio"
          aria-checked={value === p.id}
          className={value === p.id ? 'active' : ''}
          title={p.hint}
          onClick={() => onChange(p.id)}
        >
          {compact ? p.shortLabel : p.label}
        </button>
      ))}
    </div>
  );
}
