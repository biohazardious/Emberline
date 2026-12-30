/**
 * API contracts: values a project's compose file asks for (`${NAME:?...}`), entered on Project settings
 * (`/api/projects/:id/container-preview/values`). A value is never sent back to the web app.
 */
import { z } from 'zod';

export const COMPOSE_VALUES_MAX = 50;

/** Names that would steer Docker, Emberline or the shell instead of the project's file. */
const RESERVED =
  /^(?:DOCKER|COMPOSE|BUILDX|BUILDKIT|EMBERLINE|LD|DYLD|GIT|SSL|OTEL)_|^GO(?:DEBUG|TRACEBACK|MAXPROCS|GC|MEMLIMIT|COVERDIR)$|^(?:PATH|HOME|PWD|SHELL|IFS|ENV|TMPDIR|PORT|USER)$|^(?:HTTPS?|ALL|NO|FTP)_PROXY$/i;

export const ComposeValueName = z
  .string()
  .max(100)
  .regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'must be a variable name: letters, digits and _')
  .refine((name) => !RESERVED.test(name), 'this name is reserved for Docker or Emberline');

/** Kept exactly as typed: a space may belong to it. */
const ComposeValueText = z
  .string()
  .min(1)
  .max(4000)
  // eslint-disable-next-line no-control-regex
  .regex(/^[^\u0000-\u001f\u007f]*$/, 'must be one line');

/** `PUT`: adds or replaces these; the others stay. */
export const SaveComposeValuesBody = z
  .object({
    values: z
      .array(z.object({ name: ComposeValueName, value: ComposeValueText }).strict())
      .min(1)
      .max(COMPOSE_VALUES_MAX),
  })
  .strict();
export type SaveComposeValuesBody = z.infer<typeof SaveComposeValuesBody>;

/** A variable the compose file requires and that has no value; `hint` is the file's own words about it. */
export const MissingComposeValue = z.object({ name: z.string(), hint: z.string().nullable() });
export type MissingComposeValue = z.infer<typeof MissingComposeValue>;

export const ComposeValuesResponse = z.object({
  /** HEAD's compose file; null when there is none or the Docker engine is not available. */
  file: z.string().nullable(),
  /** `hasValue` is false once a lost secrets key took the value: it has to be entered again. */
  saved: z.array(z.object({ name: z.string(), hasValue: z.boolean() })),
  missing: z.array(MissingComposeValue),
});
export type ComposeValuesResponse = z.infer<typeof ComposeValuesResponse>;

/** What core says when a compose file requires values nobody entered. */
export const missingComposeValuesText = (file: string, names: readonly string[]): string =>
  names.length === 1
    ? `${file} needs a value for ${names[0]}.`
    : `${file} needs values for ${names.join(', ')}.`;

/** The names in a {@link missingComposeValuesText}; empty for any other text. */
export function missingComposeValueNames(text: string): string[] {
  const names = /^\S+ needs (?:a value|values) for ([A-Za-z0-9_, ]+)\.$/.exec(text.trim())?.[1];
  return names ? names.split(', ').filter((name) => ComposeValueName.safeParse(name).success) : [];
}
