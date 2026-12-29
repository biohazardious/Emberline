/**
 * Which .NET a project uses when more than one major version is installed. `emberline-dotnet` in the
 * runner chooses by the project's files; this is what a person chose in the project's settings.
 */
import path from 'node:path';
import { dotnetBesideMajor, type ProjectDotnetResponse } from '@emberline/protocol';
import type { Db } from '../db/index.js';
import { readProjectSettings, writeProjectSettings } from '../db/project-settings.js';
import { projectAt } from '../project-confine.js';
import { runnerToolsDir } from './package-manager.js';
import { dotnetIds, installedSdkVersion } from './sdk-releases.js';

const SETTINGS_KEY = 'dotnet';

function installedDotnets(db: Db): { major: number; version: string; folder: string }[] {
  const tools = runnerToolsDir();
  return ['dotnet', ...dotnetIds(db, tools)].flatMap((id) => {
    const version = installedSdkVersion(tools, id);
    const major = dotnetBesideMajor(id) ?? Number.parseInt(version ?? '', 10);
    return version === null || Number.isNaN(major)
      ? []
      : [{ major, version, folder: path.join(tools, 'sdk', id) }];
  });
}

function chosen(db: Db, projectId: string): number | null {
  const major = readProjectSettings(db, projectId)[SETTINGS_KEY];
  return typeof major === 'number' ? major : null;
}

export const projectDotnet = (db: Db, projectId: string): ProjectDotnetResponse => ({
  major: chosen(db, projectId),
  installed: installedDotnets(db).map(({ major, version }) => ({ major, version })),
});

export function chooseDotnet(db: Db, projectId: string, major: number | null): void {
  writeProjectSettings(db, projectId, { [SETTINGS_KEY]: major });
}

/** The variables of what starts in a folder of a project somebody chose a .NET for. */
export function dotnetEnv(db: Db, workspacesDir: string, cwd: string): Record<string, string> {
  const project = projectAt(db, workspacesDir, path.resolve(cwd));
  const major = project ? chosen(db, project.id) : null;
  if (major === null) return {};
  const sdk = installedDotnets(db).find((x) => x.major === major);
  // A built program finds its .NET through DOTNET_ROOT, without `dotnet`.
  return sdk ? { EMBERLINE_DOTNET: String(major), DOTNET_ROOT: sdk.folder } : {};
}

/** What a run's agent is told when there is more than one; null otherwise. */
export function dotnetPrompt(db: Db): string | null {
  const majors = installedDotnets(db).map(({ major }) => major);
  if (majors.length < 2) return null;
  return `Several .NET SDKs are installed (${majors.join(', ')}). \`dotnet\` starts the one the project's global.json or target framework needs, so for a new project on another version than .NET ${majors[0]}, write a global.json that names it first.`;
}
