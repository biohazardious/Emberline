/**
 * Which version of Java and .NET a project uses when more than one is installed. `emberline-version` in
 * the runner chooses by the project's files; this is what a person chose in the project's settings.
 */
import path from 'node:path';
import { type ProjectSdkVersionsResponse, sdkBeside, VersionedSdk } from '@emberline/protocol';
import type { Db } from '../db/index.js';
import { readProjectSettings, writeProjectSettings } from '../db/project-settings.js';
import { projectAt } from '../project-confine.js';
import { runnerToolsDir } from './package-manager.js';
import { besideIds, installedSdkVersion, USUAL_MAJOR } from './sdk-releases.js';

const SETTINGS_KEY = 'sdkVersions';

/** The installed major versions, the oldest first. */
function installedMajors(db: Db, sdk: VersionedSdk): number[] {
  const tools = runnerToolsDir();
  const there = (id: string) => installedSdkVersion(tools, id) !== null;
  return [sdk, ...besideIds(db, tools).filter((id) => sdkBeside(id)?.sdk === sdk)]
    .filter((id) => there(id) || (id === 'java' && there('android'))) // The Android SDK brings the same Java.
    .map((id) => sdkBeside(id)?.major ?? USUAL_MAJOR[sdk])
    .sort((a, b) => a - b);
}

/** Emberline's own while it is there; else the newest, as `emberline-version` does. */
const usual = (sdk: VersionedSdk, installed: number[]): number =>
  installed.includes(USUAL_MAJOR[sdk]) ? USUAL_MAJOR[sdk] : installed.at(-1)!;

type Chosen = Partial<Record<VersionedSdk, number | null>>;
const chosen = (db: Db, projectId: string): Chosen =>
  (readProjectSettings(db, projectId)[SETTINGS_KEY] as Chosen | undefined) ?? {};

export function projectSdkVersions(db: Db, projectId: string): ProjectSdkVersionsResponse {
  const choice = chosen(db, projectId);
  return {
    sdks: VersionedSdk.options.flatMap((sdk) => {
      const installed = installedMajors(db, sdk);
      if (installed.length < 2) return [];
      // One that was removed since is no longer used either.
      const major = installed.find((x) => x === choice[sdk]) ?? null;
      return [{ sdk, major, usual: usual(sdk, installed), installed }];
    }),
  };
}

export function chooseSdkVersion(db: Db, projectId: string, sdk: VersionedSdk, major: number | null): void {
  writeProjectSettings(db, projectId, { [SETTINGS_KEY]: { ...chosen(db, projectId), [sdk]: major } });
}

/** The variables of what starts in a folder, for the versions its project uses. */
export function sdkVersionEnv(db: Db, workspacesDir: string, cwd: string): Record<string, string> {
  const project = projectAt(db, workspacesDir, path.resolve(cwd));
  const choice = project ? chosen(db, project.id) : {};
  const java = installedMajors(db, 'java');
  const env: Record<string, string> = {};
  // Empty, `gradlew` and `mvnw` start the `java` on PATH, which is the one that chooses.
  if (java.some((major) => major !== USUAL_MAJOR.java)) env.JAVA_HOME = '';
  if (choice.java && java.includes(choice.java)) env.EMBERLINE_JAVA = String(choice.java);
  if (choice.dotnet && installedMajors(db, 'dotnet').includes(choice.dotnet)) {
    env.EMBERLINE_DOTNET = String(choice.dotnet);
    // A built program finds its .NET through this, without `dotnet`.
    const folder = choice.dotnet === USUAL_MAJOR.dotnet ? 'dotnet' : `dotnet-${choice.dotnet}`;
    env.DOTNET_ROOT = path.join(runnerToolsDir(), 'sdk', folder);
  }
  return env;
}

const PROMPTS: Record<VersionedSdk, string> = {
  java: "Several versions of Java are installed ({all}). `java`, `mvn` and `./gradlew` start the one the project's .java-version or build files need, so for a new project on another version than Java {usual}, write its number to .java-version first.",
  dotnet:
    "Several .NET SDKs are installed ({all}). `dotnet` starts the one the project's global.json or target framework needs, so for a new project on another version than .NET {usual}, write a global.json that names it first.",
};

/** What a run's agent is told when there is more than one version of an SDK; null otherwise. */
export function sdkVersionsPrompt(db: Db): string | null {
  const told = VersionedSdk.options.flatMap((sdk) => {
    const installed = installedMajors(db, sdk);
    if (installed.length < 2) return [];
    return [
      PROMPTS[sdk].replace('{all}', installed.join(', ')).replace('{usual}', String(usual(sdk, installed))),
    ];
  });
  return told.join('\n\n') || null;
}
