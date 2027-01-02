/**
 * Whether a project's agents, builds and checks may use the Docker engine. All projects share that one
 * engine, and who reaches it can open everything in it: the containers and volumes of other projects
 * too. So a person allows it for a project. Emberline's own previews of a compose file need no leave:
 * core runs them, in the ops container.
 */
import { eq } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { projectSettings } from '../db/schema.js';

export function dockerAllowed(db: Db, projectId: string): boolean {
  const row = db
    .select({ settings: projectSettings.settings })
    .from(projectSettings)
    .where(eq(projectSettings.projectId, projectId))
    .get();
  return (row?.settings as { docker?: unknown } | null | undefined)?.docker === true;
}

/** The first prompt of a run gets it where the engine answers and the project may not use it. */
export const NO_DOCKER_PROMPT =
  'Docker is not open to this project. If the task cannot be done or checked without it, say so in your summary: ' +
  'the owner can allow it in the project settings, under Agents.';
