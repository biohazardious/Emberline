/**
 * Personas as data: the roles a task can be given to. The predefined ones ship with Emberline and can
 * be edited; people add their own. Like the model catalog, the list is set at run time (core from its
 * settings, the web app from core's answer), and the helpers here read it.
 */
import { z } from 'zod';
import type { ModelCapabilityTier } from './runs.js';

/** The personas Emberline ships. Its own workflows (order of tasks, review rules) know only these. */
export const BuiltinPersona = z.enum([
  'product_owner',
  'architect',
  'ui_ux',
  'coder',
  'dba',
  'qa',
  'security',
]);
export type BuiltinPersona = z.infer<typeof BuiltinPersona>;

/** What a persona someone adds can work like: any predefined one but the Product Owner, who splits work up. */
export const PersonaBase = BuiltinPersona.exclude(['product_owner']);
export type PersonaBase = z.infer<typeof PersonaBase>;

/** Emberline starts these two itself (plans, conflicts, untagged work): editable, never deleted. */
export const REQUIRED_PERSONAS: readonly string[] = ['coder', 'product_owner'] satisfies BuiltinPersona[];

export const PERSONA_ID_RE = /^[a-z][a-z0-9_]{0,39}$/;
/** Personas someone added, deleted ones included: they stay on record for the tasks they did. */
export const MAX_CUSTOM_PERSONAS = 60;

const PersonaLabel = z.string().trim().min(1).max(40);
const PersonaShortLabel = z.string().trim().min(1).max(8);
const PersonaHint = z.string().trim().max(200);
const PersonaInstructions = z.string().trim().max(10_000);
const PersonaStrength = z.number().int().min(1).max(5);

export const Persona = z.object({
  id: z.string().regex(PERSONA_ID_RE),
  builtIn: z.boolean(),
  /** The predefined persona whose place in the order of tasks, review rules and commit type it has. */
  basedOn: BuiltinPersona,
  label: PersonaLabel,
  shortLabel: PersonaShortLabel,
  /** What it is for, in one sentence: shown in the pickers and to the agent that plans work. */
  hint: PersonaHint,
  /** What its agent is told before the task. */
  instructions: PersonaInstructions,
  /** The model strength it aims for, 1 to 5. */
  strength: PersonaStrength,
  /** A predefined persona that no longer is as it shipped. */
  edited: z.boolean(),
  /** Deleted: no longer offered, but its finished tasks still show its name. */
  removed: z.boolean(),
  /** Who takes the work that still names a deleted persona. */
  replacedBy: z.string().regex(PERSONA_ID_RE).nullable(),
});
export type Persona = z.infer<typeof Persona>;

const PERSONA_FIELDS = {
  label: PersonaLabel,
  shortLabel: PersonaShortLabel,
  hint: PersonaHint,
  instructions: PersonaInstructions,
  strength: PersonaStrength,
};

export const CreatePersonaBody = z
  .object({
    ...PERSONA_FIELDS,
    shortLabel: PersonaShortLabel.optional(),
    hint: PersonaHint.default(''),
    instructions: PersonaInstructions.min(1),
    basedOn: PersonaBase.default('coder'),
    /** Its agents, tools and skills start as this persona's; absent: those of `basedOn`. */
    copyOf: z.string().regex(PERSONA_ID_RE).optional(),
  })
  .strict();
export type CreatePersonaBody = z.input<typeof CreatePersonaBody>;

export const UpdatePersonaBody = z
  .object({ ...PERSONA_FIELDS, basedOn: PersonaBase })
  .partial()
  .strict();
export type UpdatePersonaBody = z.input<typeof UpdatePersonaBody>;

export const RemovePersonaBody = z.object({ replacement: z.string().regex(PERSONA_ID_RE) }).strict();
export type RemovePersonaBody = z.input<typeof RemovePersonaBody>;

/** What deleting a persona would touch. */
export const PersonaUse = z.object({ openTasks: z.number().int().nonnegative() });
export type PersonaUse = z.infer<typeof PersonaUse>;

export type BuiltinPersonaText = Pick<Persona, 'label' | 'shortLabel' | 'hint' | 'strength'>;

export const BUILTIN_PERSONAS: Record<BuiltinPersona, BuiltinPersonaText> = {
  coder: {
    label: 'Coder',
    shortLabel: 'DEV',
    hint: 'Implements features and fixes bugs with tests',
    strength: 4,
  },
  product_owner: {
    label: 'Product Owner',
    shortLabel: 'PO',
    hint: 'Refines PROJECT.md, user stories, and acceptance criteria',
    strength: 5,
  },
  architect: {
    label: 'Architect',
    shortLabel: 'ARCH',
    hint: 'Designs module boundaries, contracts, and repo structure',
    strength: 5,
  },
  ui_ux: {
    label: 'UI/UX',
    shortLabel: 'UI/UX',
    hint: 'Polishes layout, design system, accessibility, and interactions',
    strength: 4,
  },
  dba: {
    label: 'DBA',
    shortLabel: 'DBA',
    hint: 'Designs schemas, migrations, indexes, and queries',
    strength: 4,
  },
  qa: {
    label: 'QA',
    shortLabel: 'QA',
    hint: 'Writes unit/integration/E2E tests and verifies edge cases',
    strength: 3,
  },
  security: {
    label: 'Security',
    shortLabel: 'SEC',
    hint: 'Audits auth, input validation, permissions, and secrets',
    strength: 4,
  },
};

export const BUILTIN_PERSONA_IDS = Object.keys(BUILTIN_PERSONAS) as BuiltinPersona[];

/** The predefined personas as they ship; without their instructions, which core adds. */
const shipped = (): Persona[] =>
  BUILTIN_PERSONA_IDS.map((id) => ({
    id,
    builtIn: true,
    basedOn: id,
    ...BUILTIN_PERSONAS[id],
    instructions: '',
    edited: false,
    removed: false,
    replacedBy: null,
  }));

let personas: readonly Persona[] = shipped();
let byId = new Map(personas.map((p) => [p.id, p]));

/** Replaces the run-time list; null goes back to the shipped one. */
export function setPersonas(list: readonly Persona[] | null): void {
  if (list === personas) return;
  personas = list && list.length > 0 ? list : shipped();
  byId = new Map(personas.map((p) => [p.id, p]));
}

/** Every persona, deleted ones too. */
export const allPersonas = (): readonly Persona[] => personas;

/** The personas new work can be given to. */
export const activePersonas = (): Persona[] => personas.filter((p) => !p.removed);

export const findPersona = (id: string | null | undefined): Persona | undefined =>
  id ? byId.get(id) : undefined;

/** The predefined persona `id` works like; `coder` for one nobody knows. */
export const personaBase = (id: string | null | undefined): BuiltinPersona =>
  findPersona(id)?.basedOn ?? 'coder';

/** Who does new work given to `id`: a deleted persona's stand-in, `coder` for one nobody knows. */
export function resolvePersona(id: string): string {
  const seen = new Set<string>();
  let at = findPersona(id);
  while (at?.removed && !seen.has(at.id)) {
    seen.add(at.id);
    at = findPersona(at.replacedBy);
  }
  return at && !at.removed ? at.id : 'coder';
}

/** A persona id that exists: predefined, added, or deleted (its old tasks still name it). */
export const AgentPersona = z
  .string()
  .refine((id) => byId.has(id), { error: (issue) => `There is no persona "${String(issue.input)}".` });
export type AgentPersona = z.infer<typeof AgentPersona>;

export const tierOfStrength = (strength: number): ModelCapabilityTier =>
  strength >= 4 ? 'high' : strength === 3 ? 'medium' : 'low';

/** The model strength a persona aims for. */
export const personaStrength = (id: string | null | undefined): number => findPersona(id)?.strength ?? 4;
