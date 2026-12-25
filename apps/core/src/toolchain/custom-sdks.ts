/**
 * SDKs a person added in Settings: an archive with its checksum, unpacked by `emberline-sdk` into the
 * runner-tools volume. What was approved is kept in core's database, which agents cannot write; the
 * volume only says what is there.
 */
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { type CustomSdk, CustomSdkInput, customSdkId, SDK_FOLDER } from '@emberline/protocol';
import { type Db, getSetting, setSetting } from '../db/index.js';
import { badRequest, conflict, notFound } from '../errors.js';
import { readWorktreeBytes } from '../runs/git.js';
import { runnerToolsDir } from './package-manager.js';

const SETTING = 'customSdks';
export const CUSTOM_SDK_PREFIX = 'custom-';
const MAX_SUGGESTIONS = 10;
const MAX_SUGGESTION_BYTES = 32 * 1024;

const customDir = () => path.join(runnerToolsDir(), 'sdk', 'custom');

export const customSdks = (db: Db): CustomSdk[] => getSetting<CustomSdk[]>(db, SETTING) ?? [];

export function findCustomSdk(db: Db, id: string): CustomSdk {
  const sdk = customSdks(db).find(({ name }) => customSdkId(name) === id);
  if (!sdk) throw notFound('no such SDK');
  return sdk;
}

export function addCustomSdk(db: Db, sdk: CustomSdk): void {
  const id = customSdkId(sdk.name);
  if (!id) throw badRequest('Write a name of up to 40 letters, digits and spaces.');
  const known = customSdks(db);
  if (known.some(({ name }) => customSdkId(name) === id))
    throw conflict(`There is an SDK named ${sdk.name} already. Remove it first.`);
  const names = new Set(sdk.variables.map(({ name }) => name));
  const taken = known.flatMap(({ variables }) => variables).find(({ name }) => names.has(name));
  if (taken) throw conflict(`Another SDK sets ${taken.name} already.`);
  setSetting(db, SETTING, [...known, sdk]);
}

export function forgetCustomSdk(db: Db, id: string): void {
  setSetting(
    db,
    SETTING,
    customSdks(db).filter(({ name }) => customSdkId(name) !== id),
  );
}

/** Whether exactly what was approved is unpacked: the marker names the archive's checksum. */
export function customSdkInstalled(sdk: CustomSdk): boolean {
  try {
    const marker = path.join(customDir(), '.installed', customSdkId(sdk.name));
    // Agents can write there: only a plain, short file is read, since a pipe would never end.
    const file = lstatSync(marker);
    return file.isFile() && file.size < 1024 && readFileSync(marker, 'utf8').split('\n')[1] === sdk.sha256;
  } catch {
    return false;
  }
}

const installedCustomSdks = (db: Db) =>
  customSdks(db)
    .filter(customSdkInstalled)
    .map((sdk) => ({ sdk, folder: path.join(customDir(), customSdkId(sdk.name)) }));

/** The variables of the installed ones, for everything an agent or a check starts. */
export function customSdkEnv(db: Db): Record<string, string> {
  return Object.fromEntries(
    installedCustomSdks(db).flatMap(({ sdk, folder }) =>
      sdk.variables.map(({ name, value }) => [name, value.replaceAll(SDK_FOLDER, folder)]),
    ),
  );
}

/** What a run's agent is told of them; null without any. */
export function customSdkPrompt(db: Db): string | null {
  const installed = installedCustomSdks(db);
  if (installed.length === 0) return null;
  const list = installed.map(({ sdk, folder }) => {
    const names = sdk.variables.map(({ name }) => name).join(', ');
    return `- ${sdk.name}, in ${folder}${names ? ` (sets ${names})` : ''}`;
  });
  return `The owner added these SDKs to the runner; their programs are on PATH. Use them instead of downloading them again:\n${list.join('\n')}`;
}

/**
 * What agents asked for with `emberline-sdk suggest` and nobody added yet. Agents write these files:
 * they are read through a checked, capped descriptor, and one that is not a valid SDK is left out.
 */
export async function suggestedSdks(db: Db): Promise<CustomSdk[]> {
  const dir = path.join(customDir(), '.suggested');
  if (!existsSync(dir)) return [];
  const known = new Set(customSdks(db).map(({ name }) => customSdkId(name)));
  const files = readdirSync(dir)
    .filter((file) => /^[a-z0-9-]+\.json$/.test(file))
    .sort()
    .slice(0, MAX_SUGGESTIONS);
  const found = await Promise.all(
    files.map(async (file) => {
      try {
        const bytes = await readWorktreeBytes(dir, file, MAX_SUGGESTION_BYTES);
        const { data } = CustomSdkInput.safeParse(JSON.parse(bytes?.toString('utf8') ?? 'null'));
        // Dismissing it goes by the name of its file.
        return data && `${customSdkId(data.name)}.json` === file ? data : null;
      } catch {
        return null;
      }
    }),
  );
  return found.filter((sdk) => sdk !== null).filter(({ name }) => !known.has(customSdkId(name)));
}
