/**
 * Which folders a process in the runner may open (ptyd's `confine`), from the folder it starts in: a
 * project's agents, shells, setup, builds, checks and previews all start in its folder or in one of
 * its worktrees. Such a process may change its project's folder and worktrees, and read the projects
 * of its group that its agents are told about. Nothing else in the workspaces folder but pnpm's store.
 */
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import type { Confine } from '@emberline/protocol';
import { inArray } from 'drizzle-orm';
import type { Db } from './db/index.js';
import { projects } from './db/schema.js';
import { pnpmStore } from './pnpm-store.js';
import { readableProjects } from './project-groups/context.js';

const within = (dir: string, folder: string) => dir === folder || dir.startsWith(`${folder}/`);

export function confineForProjects(db: Db, workspacesDir: string): (cwd: string) => Confine | undefined {
  const root = path.resolve(workspacesDir);
  return (cwd) => {
    const dir = path.resolve(cwd);
    // In no project: a terminal for all workspaces, a sign-in, an install, core's own probes.
    if (dir === root || !within(dir, root)) return undefined;
    const own = db
      .select({ id: projects.id, path: projects.path, slug: projects.slug })
      .from(projects)
      .all()
      .map((p) => ({ id: p.id, folders: [path.resolve(p.path), path.join(root, '.worktrees', p.slug)] }))
      .flatMap((p) => p.folders.filter((f) => within(dir, f)).map((folder) => ({ ...p, folder })))
      .sort((a, b) => b.folder.length - a.folder.length)[0];
    if (!own) return { root, write: [dir], read: [] };
    // Made now: a session cannot be let into a folder that only comes later.
    const made = [own.folders[1]!, pnpmStore(root)];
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
      write: [own.folders[0]!, ...made].filter((f) => existsSync(f)),
      read: read.map((p) => path.resolve(p.path)).filter((f) => existsSync(f)),
    };
  };
}
