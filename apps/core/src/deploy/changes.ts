/** What a deploy brings to a place, and what it takes from it: the commits between two versions. */
import type { DeployChange, DeployChanges } from '@emberline/protocol';
import { and, eq, inArray } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { tickets } from '../db/schema.js';
import { badRequest, conflict, isCommandsUnavailable } from '../errors.js';
import { ticketKeyOf } from '../git-page/history.js';
import { realGit } from '../repository/git.js';

/** The commits that are read on each side. */
const READ = 500;
const OID = /^[0-9a-f]{40,64}$/;
/** A merge that was undone or brought back is a change of its own, not the task's work. */
const UNDO = /^(?:Revert|Reapply) "/;

interface Commit {
  commit: string;
  merge: boolean;
  subject: string;
}

async function onlyIn(path: string, there: string, notThere: string): Promise<Commit[]> {
  const { stdout } = await realGit(
    [
      'log',
      '--no-show-signature',
      '-n',
      String(READ + 1),
      '--format=%H%x00%P%x00%s',
      `${notThere}..${there}`,
      '--',
    ],
    path,
  );
  return stdout
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [commit = '', parents = '', subject = ''] = line.split('\0');
      return { commit, merge: parents.includes(' '), subject };
    });
}

/** One line for each task, whatever it took to get there, and one for each commit of no task. */
function told(db: Db, projectId: string, commits: readonly Commit[]): DeployChange[] {
  const keyOf = ({ subject }: Commit) => (UNDO.test(subject) ? null : ticketKeyOf(subject));
  const keys = [...new Set(commits.map(keyOf).filter((key) => key !== null))];
  const titles = new Map(
    keys.length === 0
      ? []
      : db
          .select({ key: tickets.key, title: tickets.title })
          .from(tickets)
          .where(and(eq(tickets.projectId, projectId), inArray(tickets.key, keys)))
          .all()
          .map(({ key, title }): [string, string] => [key, title]),
  );
  const seen = new Set<string>();
  return commits.flatMap((entry): DeployChange[] => {
    const key = keyOf(entry);
    if (key === null)
      return entry.merge ? [] : [{ commit: entry.commit, key: null, title: entry.subject.slice(0, 200) }];
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ commit: entry.commit, key, title: (titles.get(key) ?? entry.subject).slice(0, 200) }];
  });
}

export async function changesBetween(
  db: Db,
  project: { id: string; path: string },
  from: unknown,
  to: unknown,
): Promise<DeployChanges> {
  if (typeof from !== 'string' || typeof to !== 'string' || !OID.test(from) || !OID.test(to))
    throw badRequest('Choose two full commit ids.');
  try {
    const [added, removed] = [await onlyIn(project.path, to, from), await onlyIn(project.path, from, to)];
    return {
      added: told(db, project.id, added.slice(0, READ)),
      removed: told(db, project.id, removed.slice(0, READ)),
      more: added.length > READ || removed.length > READ,
    };
  } catch (error) {
    if (isCommandsUnavailable(error)) throw error;
    throw conflict('The two versions cannot be compared: one of them is not in the project any more.');
  }
}
