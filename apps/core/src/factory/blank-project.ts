/** A new project without a preset: its folder, the blueprint of what is known, and the first commit. */
import { tellChanged } from '../changes.js';
import { existsSync } from 'node:fs';
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { type CreateProjectBody, PROJECT_CONFLICT } from '@emberline/protocol';
import { eq } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { projects, projectSettings } from '../db/schema.js';
import { badRequest, conflict } from '../errors.js';
import { execGitFile } from '../git-exec.js';
import { slugify } from '../routes/projects.js';
import { generateClaudeInstructions, generateProjectBlueprint, initLocalGitRepository } from './blueprint.js';
import { getCommitIdentity } from './settings.js';

/** The folders a project is being created in right now, by path: nothing else may write there. */
export const foldersBeingCreated = new Set<string>();

type BlankFields = Pick<
  ReturnType<typeof CreateProjectBody.parse>,
  | 'name'
  | 'mode'
  | 'appType'
  | 'description'
  | 'techStack'
  | 'architectureNotes'
  | 'referenceDocs'
  | 'initGit'
  | 'defaultBranch'
>;

/** Writes the folder, and leaves nothing behind when that fails. */
export async function writeBlankFolder(db: Db, projectPath: string, body: BlankFields): Promise<void> {
  // Never write blueprint files or `git init` into someone's existing folder.
  if (existsSync(projectPath) && (await readdir(projectPath)).length > 0) {
    throw conflict(
      `directory already exists and is not empty: ${projectPath}`,
      PROJECT_CONFLICT.directoryExists,
    );
  }
  // An empty folder of the person's own is kept on failure, as empty as it was.
  const existed = existsSync(projectPath);
  try {
    await mkdir(projectPath, { recursive: true });
    const shouldWriteBlueprint =
      body.mode === 'wizard' ||
      Boolean(body.description.trim()) ||
      Boolean(body.techStack) ||
      Boolean(body.architectureNotes?.trim()) ||
      Boolean(body.referenceDocs?.trim());
    if (shouldWriteBlueprint) {
      const blueprintContent = generateProjectBlueprint({
        name: body.name,
        appType: body.appType,
        description: body.description,
        techStack: body.techStack ?? null,
        architectureNotes: body.architectureNotes,
        referenceDocs: body.referenceDocs,
      });
      await writeFile(path.join(projectPath, 'PROJECT.md'), blueprintContent, 'utf8');
      await writeFile(path.join(projectPath, 'CLAUDE.md'), generateClaudeInstructions(body.name), 'utf8');
    }
    // Runs need git for worktree isolation, review and merge, so new projects get a repository
    // unless the caller opts out. The runner or ops not able to run it fails the create.
    const shouldInitGit = body.initGit ?? true;
    if (shouldInitGit) {
      await initLocalGitRepository(projectPath, body.defaultBranch ?? 'main', getCommitIdentity(db));
    }
  } catch (err) {
    const leftovers = existed
      ? (await readdir(projectPath).catch(() => [])).map((e) => path.join(projectPath, e))
      : [projectPath];
    for (const entry of leftovers) await rm(entry, { recursive: true, force: true }).catch(() => undefined);
    throw err;
  }
}

/** The name as it is while nothing has it, or else with a number: "Shop 2". */
export function freeProjectName(db: Db, workspacesDir: string, name: string): string {
  const taken = (candidate: string) => {
    const slug = slugify(candidate);
    return (
      existsSync(path.join(workspacesDir, slug)) ||
      db.select({ id: projects.id }).from(projects).where(eq(projects.slug, slug)).get() !== undefined
    );
  };
  if (!taken(name)) return name;
  for (let n = 2; n < 100; n += 1) {
    // Short enough that the number is not cut off the folder's name.
    const candidate = `${name.slice(0, 40).trim()} ${n}`;
    if (!taken(candidate)) return candidate;
  }
  return name;
}

/** Creates the project the assistant proposed, under the id its card has already. */
export async function createBlankProject(
  db: Db,
  workspacesDir: string,
  { id, name, description }: { id: string; name: string; description: string },
): Promise<void> {
  const slug = slugify(name);
  if (!slug) throw badRequest('name must contain at least one letter or digit');
  const projectPath = path.join(workspacesDir, slug);
  if (foldersBeingCreated.has(projectPath))
    throw conflict(`a project with slug "${slug}" is being created`, PROJECT_CONFLICT.beingCreated);
  if (db.select({ id: projects.id }).from(projects).where(eq(projects.slug, slug)).get())
    throw conflict(`a project with slug "${slug}" already exists`, PROJECT_CONFLICT.nameTaken);
  foldersBeingCreated.add(projectPath);
  try {
    await writeBlankFolder(db, projectPath, { name, description, mode: 'wizard', appType: 'custom' });
    try {
      // Its first task starts at once and needs the commit.
      await execGitFile(['rev-parse', '--verify', 'HEAD'], { cwd: projectPath }).catch(() => {
        throw new Error('git init failed');
      });
      db.transaction((tx) => {
        tellChanged('projects');
        tx.insert(projects)
          .values({
            id,
            name,
            slug,
            repoUrl: null,
            defaultBranch: 'main',
            path: projectPath,
            appType: 'custom',
            description,
            techStack: null,
            createdAt: new Date(),
            sshKeyChoice: 'shared',
          })
          .run();
        tx.insert(projectSettings)
          .values({ projectId: id, settings: { importSource: 'new' } })
          .run();
      });
    } catch (err) {
      await rm(projectPath, { recursive: true, force: true }).catch(() => undefined);
      throw err;
    }
  } finally {
    foldersBeingCreated.delete(projectPath);
  }
}
