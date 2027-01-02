/**
 * Which folders a process in the runner may open (ptyd's `confine`), from the folder it starts in: a
 * project's agents, shells, setup, builds, checks and previews all start in its folder or in one of
 * its worktrees. Such a process may change its project's folder and worktrees, and read the projects
 * of its group that its agents are told about. Nothing else in the workspaces folder but its home
 * (project-home.ts) and pnpm's store. Outside it, the agents' sign-ins are closed but for the one the
 * process was started with, as are the runner's home, and the key to the Docker engine unless the
 * project may use that.
 */
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import type { Confine } from '@emberline/protocol';
import { inArray } from 'drizzle-orm';
import type { Db } from './db/index.js';
import { projects } from './db/schema.js';
import { pnpmStore, storeOf } from './pnpm-store.js';
import { dockerAllowed } from './docker/allowed.js';
import { homeAccess, projectHome } from './project-home.js';
import { readableProjects } from './project-groups/context.js';
import { signInAccess, type SignInAccess } from './sign-ins.js';

const within = (dir: string, folder: string) => dir === folder || dir.startsWith(`${folder}/`);

/** The project a folder belongs to: its own folder or that of its worktrees. */
export function projectAt(db: Db, workspacesDir: string, dir: string) {
  const root = path.resolve(workspacesDir);
  return db
    .select({ id: projects.id, path: projects.path, slug: projects.slug })
    .from(projects)
    .all()
    .map((p) => ({ id: p.id, folders: [path.resolve(p.path), path.join(root, '.worktrees', p.slug)] }))
    .flatMap((p) => p.folders.filter((f) => within(dir, f)).map((folder) => ({ ...p, folder })))
    .sort((a, b) => b.folder.length - a.folder.length)[0];
}

export function confineForProjects(
  db: Db,
  workspacesDir: string,
  /** The folder with the client certificate of the Docker engine; null: there is none to close. */
  dockerKey: string | null = null,
): (cwd: string, signIn?: SignInAccess) => Confine | undefined {
  const root = path.resolve(workspacesDir);
  const closedDocker = dockerKey ? [dockerKey] : [];
  const inProject = (dir: string, ownHome: boolean): Confine => {
    const own = projectAt(db, root, dir);
    if (!own) return { root, write: [dir], read: [], closed: closedDocker };
    const home = ownHome ? homeAccess(root, own.id, [own.folders[0]!, own.folder, dir]) : null;
    const store = home ? storeOf(root, projectHome(root, own.id), [own.folders[0]!, dir]) : pnpmStore(root);
    // Made now: a session cannot be let into a folder that only comes later.
    const made = [own.folders[1]!, store];
    for (const folder of made) {
      try {
        mkdirSync(folder, { recursive: true });
      } catch {
        // The session starts without it.
      }
    }
    const readable = readableProjects(db, own.id);
    const read =
      readable.length === 0
        ? []
        : db.select({ path: projects.path }).from(projects).where(inArray(projects.id, readable)).all();
    return {
      root,
      write: [own.folders[0]!, ...made, ...(home?.write ?? [])].filter((f) => existsSync(f)),
      read: [...read.map((p) => path.resolve(p.path)), ...(home?.read ?? [])].filter((f) => existsSync(f)),
      closed: [...(home?.closed ?? []), ...(dockerAllowed(db, own.id) ? [] : closedDocker)],
    };
  };
  return (cwd, signIn) => {
    const dir = path.resolve(cwd);
    const { closed, open } = signInAccess(signIn);
    if (dir === root || !within(dir, root)) {
      // In no project: a terminal for all workspaces, a sign-in, an install, core's own probes. An
      // agent that answers there (a reviewer in a folder of its own) still gets no other's sign-in.
      if (!signIn || !closed || !existsSync(root)) return undefined;
      return { root, write: [root, ...open], read: [], closed: [closed, ...closedDocker] };
    }
    // An agent whose sign-in still lies in the runner's home has to work there.
    const ownHome = !signIn || open.length > 0;
    const { closed: shut = [], ...confine } = inProject(dir, ownHome);
    const all = [...(closed ? [closed] : []), ...shut];
    return { ...confine, write: [...confine.write, ...open], ...(all.length > 0 ? { closed: all } : {}) };
  };
}
