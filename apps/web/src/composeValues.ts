/** The values a project's compose file asks for: which fields to show, and where they are entered. */
import {
  ComposeValueName,
  type ComposeValuesResponse,
  type MissingComposeValue,
  missingComposeValueNames,
} from '@emberline/protocol';
import { REFRESH_FAILED } from './containerPreview';
import { projectPath } from './projectPaths';

/** The query parameter of Project settings that names the values a failed preview asked for. */
const ASKED = 'values';

/** Where to enter the values a failed preview names; null when it failed for another reason. */
export function composeValuesPath(projectId: string, error: string | null | undefined): string | null {
  const names = missingComposeValueNames((error ?? '').replace(REFRESH_FAILED, ''));
  return names.length > 0
    ? projectPath(projectId, 'settings', { tab: 'preview', [ASKED]: names.join(',') })
    : null;
}

export const askedValues = (search: string): string[] =>
  (new URLSearchParams(search).get(ASKED) ?? '')
    .split(',')
    .filter((name) => ComposeValueName.safeParse(name).success);

/** What the compose file misses, and what a preview of a task asked for (its file can be newer than main's). */
export function valuesToEnter(
  { missing, saved }: ComposeValuesResponse,
  asked: readonly string[],
): MissingComposeValue[] {
  const known = new Set([
    ...missing.map((m) => m.name),
    ...saved.filter((s) => s.hasValue).map((s) => s.name),
  ]);
  return [
    ...missing,
    ...[...new Set(asked)].filter((name) => !known.has(name)).map((name) => ({ name, hint: null })),
  ];
}

/** A name that stands for something secret: Emberline offers to make the value up. */
export const looksSecret = (name: string): boolean => /TOKEN|SECRET|PASS|PWD|KEY|SALT/i.test(name);

/** 256 random bits; `getRandomValues` also works on a page without HTTPS. */
export const randomValue = (): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, '0')).join('');
