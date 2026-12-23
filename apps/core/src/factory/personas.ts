/**
 * The personas of this installation: the predefined ones with a person's edits, and those someone
 * added. A deleted persona stays on record with its stand-in, so finished tasks keep its name and
 * whatever still names it (a roadmap item, an issue label, a file an agent wrote) goes to the stand-in.
 */
import { PERSONA_CATALOG } from '@emberline/adapter-claude';
import {
  BUILTIN_PERSONA_IDS,
  BUILTIN_PERSONAS,
  type BuiltinPersona,
  CreatePersonaBody,
  MAX_CUSTOM_PERSONAS,
  Persona,
  REQUIRED_PERSONAS,
  setPersonas,
  UpdatePersonaBody,
} from '@emberline/protocol';
import { type Db, getSetting, setSetting } from '../db/index.js';
import { HttpError } from '../errors.js';

const PERSONAS_KEY = 'factory.personas';

type Edits = Partial<Pick<Persona, 'label' | 'shortLabel' | 'hint' | 'instructions' | 'strength'>>;
type AddedPersona = Omit<Persona, 'builtIn' | 'edited' | 'removed' | 'replacedBy'>;

interface StoredPersonas {
  /** What a person changed on a predefined persona; fields equal to the shipped ones are not stored. */
  edits: Partial<Record<BuiltinPersona, Edits>>;
  added: AddedPersona[];
  /** Deleted personas and who took over from them. */
  removed: Record<string, string>;
}

const isBuiltin = (id: string): id is BuiltinPersona => id in BUILTIN_PERSONAS;

const shippedFields = (id: BuiltinPersona): Required<Edits> => ({
  ...BUILTIN_PERSONAS[id],
  instructions: PERSONA_CATALOG[id].systemPrompt,
});

function readStored(db: Db): StoredPersonas {
  const raw = getSetting<Partial<StoredPersonas>>(db, PERSONAS_KEY);
  return { edits: raw?.edits ?? {}, added: raw?.added ?? [], removed: raw?.removed ?? {} };
}

/** Every persona, deleted ones too; the predefined ones first. Hands the list to the protocol helpers. */
export function readPersonas(db: Db): Persona[] {
  const stored = readStored(db);
  const removal = (id: string) => ({
    removed: id in stored.removed,
    replacedBy: stored.removed[id] ?? null,
  });
  const list = [
    ...BUILTIN_PERSONA_IDS.map((id): Persona => {
      const edits = stored.edits[id] ?? {};
      return {
        id,
        builtIn: true,
        basedOn: id,
        ...shippedFields(id),
        ...edits,
        edited: Object.keys(edits).length > 0,
        ...removal(id),
      };
    }),
    // An entry that no longer validates must not fail every read of the settings.
    ...stored.added.flatMap((p) => {
      const parsed = Persona.safeParse({ ...p, builtIn: false, edited: false, ...removal(p.id) });
      return parsed.success ? [parsed.data] : [];
    }),
  ];
  setPersonas(list);
  return list;
}

function save(db: Db, stored: StoredPersonas): Persona[] {
  setSetting(db, PERSONAS_KEY, stored);
  return readPersonas(db);
}

function known(list: readonly Persona[], id: string): Persona {
  const persona = list.find((p) => p.id === id);
  if (!persona) throw new HttpError(404, 'not_found', 'There is no such persona.');
  return persona;
}

/** Two personas with one name cannot be told apart in a picker. */
function refuseTakenLabel(list: readonly Persona[], label: string, except?: string): void {
  const same = (a: string) => a.trim().toLowerCase() === label.trim().toLowerCase();
  if (list.some((p) => !p.removed && p.id !== except && same(p.label)))
    throw new HttpError(409, 'persona_exists', `There is already a persona called ${label}.`);
}

/** Letters `normalize('NFD')` does not take apart. */
const PLAIN_LETTERS: Record<string, string> = { ı: 'i', ø: 'o', ß: 'ss', æ: 'ae', œ: 'oe', ł: 'l', đ: 'd' };

/** An id agents can write in a tickets file: `Docs writer` → `docs_writer`. */
export function personaIdFrom(label: string, taken: ReadonlySet<string>): string {
  const words = label
    .toLowerCase()
    .replace(/[ıøßæœłđ]/g, (c) => PLAIN_LETTERS[c] ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^[^a-z]+|_+$/g, '')
    .slice(0, 34)
    .replace(/_+$/, '');
  const base = words || 'persona';
  let id = base;
  // `constructor` is on every object, so a record keyed by persona would seem to have it already.
  for (let n = 2; taken.has(id) || id in {}; n += 1) id = `${base}_${n}`;
  return id;
}

/** `Docs writer` → `DW`, `Release` → `REL`: for the narrow places a name does not fit. */
export function shortLabelFrom(label: string): string {
  const words = label.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const short =
    words.length > 1 ? words.map((w) => [...w][0]).join('') : [...label.trim()].slice(0, 3).join('');
  return [...short.toUpperCase()].slice(0, 4).join('') || 'P';
}

export function addPersona(db: Db, input: CreatePersonaBody): Persona {
  const { copyOf: _copyOf, ...body } = CreatePersonaBody.parse(input);
  const list = readPersonas(db);
  refuseTakenLabel(list, body.label);
  const stored = readStored(db);
  if (stored.added.length >= MAX_CUSTOM_PERSONAS)
    throw new HttpError(
      409,
      'too_many_personas',
      `Emberline keeps up to ${MAX_CUSTOM_PERSONAS} added personas.`,
    );
  const id = personaIdFrom(body.label, new Set(list.map((p) => p.id)));
  const added: AddedPersona = { ...body, id, shortLabel: body.shortLabel ?? shortLabelFrom(body.label) };
  return known(save(db, { ...stored, added: [...stored.added, added] }), id);
}

export function editPersona(db: Db, id: string, input: UpdatePersonaBody): Persona {
  const { basedOn, ...fields } = UpdatePersonaBody.parse(input);
  const list = readPersonas(db);
  const current = known(list, id);
  if (fields.label) refuseTakenLabel(list, fields.label, id);
  const stored = readStored(db);
  if (!isBuiltin(id)) {
    if (fields.instructions === '')
      throw new HttpError(400, 'persona_instructions', 'Write what this persona should do.');
    const added = stored.added.map((p) =>
      p.id === id ? { ...p, ...fields, ...(basedOn && { basedOn }) } : p,
    );
    return known(save(db, { ...stored, added }), id);
  }
  const shipped = shippedFields(id);
  // An emptied text goes back to the shipped one rather than leaving the agent without instructions.
  const next = {
    ...current,
    ...fields,
    instructions:
      fields.instructions || (fields.instructions === '' ? shipped.instructions : current.instructions),
  };
  const edits: Edits = Object.fromEntries(
    (Object.keys(shipped) as (keyof Edits)[])
      .filter((key) => next[key] !== shipped[key])
      .map((key) => [key, next[key]]),
  );
  const { [id]: _before, ...others } = stored.edits;
  return known(
    save(db, { ...stored, edits: Object.keys(edits).length > 0 ? { ...others, [id]: edits } : others }),
    id,
  );
}

/** Puts a predefined persona back to how it shipped. */
export function resetPersona(db: Db, id: string): Persona {
  known(readPersonas(db), id);
  if (!isBuiltin(id))
    throw new HttpError(409, 'persona_not_predefined', 'Only a predefined persona can be reset.');
  const stored = readStored(db);
  const { [id]: _before, ...edits } = stored.edits;
  return known(save(db, { ...stored, edits }), id);
}

export function removePersona(db: Db, id: string, replacement: string): Persona {
  const list = readPersonas(db);
  const persona = known(list, id);
  if (REQUIRED_PERSONAS.includes(id))
    throw new HttpError(
      409,
      'persona_required',
      `Emberline needs ${persona.label} itself. You can edit it instead.`,
    );
  const standIn = list.find((p) => p.id === replacement);
  if (!standIn || standIn.removed || standIn.id === id)
    throw new HttpError(400, 'persona_replacement', 'Pick another persona to take over its open tasks.');
  const stored = readStored(db);
  return known(save(db, { ...stored, removed: { ...stored.removed, [id]: replacement } }), id);
}

export function restorePersona(db: Db, id: string): Persona {
  const list = readPersonas(db);
  const persona = known(list, id);
  if (!persona.removed) return persona;
  refuseTakenLabel(list, persona.label, id);
  const stored = readStored(db);
  const { [id]: _standIn, ...removed } = stored.removed;
  return known(save(db, { ...stored, removed }), id);
}
