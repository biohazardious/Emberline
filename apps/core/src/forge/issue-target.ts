import type { ForgeProvider } from '@emberline/protocol';
import { eq } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { tickets } from '../db/schema.js';
import { conflict } from '../errors.js';
import { inAzureProject } from './azure-issues.js';
import type { ForgeTarget } from './issues.js';
import type { ForgeService, ParsedForgeRemote } from './service.js';

export type LinkedRow = typeof tickets.$inferSelect & {
  externalSource: ForgeProvider;
  externalNumber: number;
  externalUrl: string;
  externalId: string;
};

export function linkedRow(db: Db, ticketId: string | null | undefined): LinkedRow | null {
  if (!ticketId) return null;
  const row = db.select().from(tickets).where(eq(tickets.id, ticketId)).get();
  if (!row?.externalSource || !row.externalId || row.externalNumber === null || !row.externalUrl) return null;
  return row as LinkedRow;
}

/** Whether the issue is one of the repository: its path starts with the repository's, in any URL style. */
function issueInRepo(issueUrl: string, remote: ParsedForgeRemote): boolean {
  if (remote.provider === 'azure') return inAzureProject(issueUrl, remote.repoWebUrl);
  try {
    return new URL(issueUrl).pathname.toLowerCase().startsWith(`/${remote.repoPath.toLowerCase()}/`);
  } catch {
    return false;
  }
}

/** The project's forge, and only when it is still the repository the issue is in. */
export async function targetFor(forge: ForgeService, row: LinkedRow): Promise<ForgeTarget> {
  const target = await forge.projectRemote(row.projectId);
  if (target.remote.provider !== row.externalSource || !issueInRepo(row.externalUrl, target.remote))
    throw conflict(`the project's repository is no longer the one the issue of ${row.key} is in`);
  return target;
}

/** Where the issue of a task is. */
export async function issueTarget(
  db: Db,
  forge: ForgeService,
  ticketId: string,
): Promise<{ target: ForgeTarget; number: number }> {
  const row = linkedRow(db, ticketId);
  if (!row) throw conflict('this task was not made from an issue');
  return { target: await targetFor(forge, row), number: row.externalNumber };
}
