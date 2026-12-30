/**
 * The values a person entered for the variables of a project's compose file. They reach the containers
 * through compose's own interpolation, from the environment of core's `docker compose` commands: never
 * a file in the workspace, never git.
 */
import {
  COMPOSE_VALUES_MAX,
  type ComposeValuesResponse,
  type MissingComposeValue,
  SaveComposeValuesBody,
} from '@emberline/protocol';
import { and, asc, eq } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { composeValues } from '../db/schema.js';
import { conflict, notFound } from '../errors.js';
import { passwordMask } from '../test-accounts/store.js';
import { clipText, stripControlChars } from '../text/control-chars.js';

const HINT_MAX_CHARS = 300;
const MAX_MISSING = 50;

const rowsOf = (db: Db, projectId: string) =>
  db
    .select()
    .from(composeValues)
    .where(eq(composeValues.projectId, projectId))
    .orderBy(asc(composeValues.name))
    .all();

export const savedComposeValues = (db: Db, projectId: string): ComposeValuesResponse['saved'] =>
  rowsOf(db, projectId).map(({ name, value }) => ({ name, hasValue: value !== '' }));

/** For the environment of a compose command. A value that a lost key took is left out, so compose asks for it. */
export const composeValuesEnv = (db: Db, projectId: string): Record<string, string> =>
  Object.fromEntries(
    rowsOf(db, projectId)
      .filter((r) => r.value !== '')
      .map((r) => [r.name, r.value]),
  );

export function saveComposeValues(db: Db, projectId: string, input: unknown): void {
  const { values } = SaveComposeValuesBody.parse(input);
  db.transaction((tx) => {
    const names = new Set([...rowsOf(tx as unknown as Db, projectId), ...values].map((v) => v.name));
    if (names.size > COMPOSE_VALUES_MAX)
      throw conflict(
        `A project can have up to ${COMPOSE_VALUES_MAX} values for its containers.`,
        'too_many_compose_values',
      );
    const updatedAt = new Date();
    for (const { name, value } of values)
      tx.insert(composeValues)
        .values({ projectId, name, value, updatedAt })
        .onConflictDoUpdate({
          target: [composeValues.projectId, composeValues.name],
          set: { value, updatedAt },
        })
        .run();
  });
}

export function deleteComposeValue(db: Db, projectId: string, name: string): void {
  const removed = db
    .delete(composeValues)
    .where(and(eq(composeValues.projectId, projectId), eq(composeValues.name, name)))
    .run();
  if (removed.changes === 0) throw notFound('no such value');
}

/**
 * The variables compose says are required and have no value (`${NAME:?hint}`), from what it printed. It
 * names all of them at once (v5) or only the first (older): then the next read names the next one.
 */
export function missingComposeValues(output: string): MissingComposeValue[] {
  const found = new Map<string, MissingComposeValue>();
  for (const raw of output.split('\n')) {
    const m = /required variable ([A-Za-z_][A-Za-z0-9_]*) is missing a value(?:: (.*))?$/.exec(
      stripControlChars(raw, '').trim().replace(/"$/, ''),
    );
    if (!m || found.has(m[1]!) || found.size >= MAX_MISSING) continue;
    found.set(m[1]!, { name: m[1]!, hint: m[2]?.trim() ? clipText(m[2].trim(), HINT_MAX_CHARS) : null });
  }
  return [...found.values()];
}

/** From this length on a value counts as a secret in what compose prints; shorter ones are ports and the like. */
const MASKED_FROM = 8;

/** Hides the longer values in compose's output, which can quote what it could not use. */
export const composeValuesMask = (values: Readonly<Record<string, string>>): ((text: string) => string) =>
  passwordMask(Object.values(values).filter((v) => v.length >= MASKED_FROM));
