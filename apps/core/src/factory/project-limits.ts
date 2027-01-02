import { type ProjectLimits, UpdateProjectLimitsBody } from '@emberline/protocol';
import { readProjectSettings, writeProjectSettings } from '../db/project-settings.js';
import type { Db } from '../db/index.js';
import { getFactorySettings } from './settings.js';

/** The numbers of the project itself, and the general ones. */
export function readProjectLimits(db: Db, projectId: string): ProjectLimits {
  const { maxParallelTicketsPerProject, maxAutoRunsPerProjectPerDay } = getFactorySettings(db);
  const own = UpdateProjectLimitsBody.safeParse(readProjectSettings(db, projectId).limits ?? {}).data ?? {};
  return {
    sameTime: own.sameTime ?? null,
    perDay: own.perDay ?? null,
    general: { sameTime: maxParallelTicketsPerProject, perDay: maxAutoRunsPerProjectPerDay },
  };
}

export function writeProjectLimits(db: Db, projectId: string, change: UpdateProjectLimitsBody): void {
  const { sameTime, perDay } = { ...readProjectLimits(db, projectId), ...change };
  writeProjectSettings(db, projectId, { limits: { sameTime, perDay } });
}

/** What holds for the project. */
export function projectLimits(db: Db, projectId: string): { sameTime: number; perDay: number } {
  const { sameTime, perDay, general } = readProjectLimits(db, projectId);
  return { sameTime: sameTime ?? general.sameTime, perDay: perDay ?? general.perDay };
}
