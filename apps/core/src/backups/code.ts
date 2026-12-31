/**
 * Projects' code and Git history for the second place of the backups: one bundle per project, which
 * `git clone` reads. It is made anew only when a branch or a tag changed.
 */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { type Db } from '../db/index.js';
import { readRepositorySettings } from '../db/project-settings.js';
import { projects } from '../db/schema.js';
import { execFileChecked, RUNNER_BIN, systemCommand } from '../command-exec.js';
import { freeBytes, MIN_FREE_BYTES } from '../disk.js';
import { runGit } from '../git-exec.js';
import { type OpenedFile, openFileUnder } from '../outputs/safe-fs.js';

const KINDS = ['refs/heads', 'refs/tags'];
const BUNDLE_TIMEOUT_MS = 30 * 60_000;
/** In the project's own Git folder: ops writes it there and core reads it. */
const PARTIAL = path.join('.git', 'emberline-backup.bundle');

export interface CodeProject {
  id: string;
  name: string;
  slug: string;
  path: string;
  /** A connected repository has the default branch too, as far as Emberline knows. */
  published: boolean;
}

export function codeProjects(db: Db): CodeProject[] {
  return db
    .select()
    .from(projects)
    .all()
    .map(({ id, name, slug, path: folder, repoUrl }) => {
      const check = readRepositorySettings(db, id).lastRemoteCheck;
      const unpublished = check !== null && !check.error && !check.published;
      return { id, name, slug, path: folder, published: Boolean(repoUrl) && !unpublished };
    });
}

/** The id keeps the copy of a deleted project apart from a new one of the same name. */
export const bundleName = ({ slug, id }: Pick<CodeProject, 'slug' | 'id'>): string =>
  `emberline-code-${slug}-${createHash('sha256').update(id).digest('hex').slice(0, 8)}.bundle`;

/** What the project's branches and tags name now, as one short text; null while there is no commit. */
export async function codeState(project: CodeProject): Promise<string | null> {
  if (!existsSync(path.join(project.path, '.git'))) return null;
  const refs = await runGit(project.path, ['for-each-ref', '--format=%(objectname) %(refname)', ...KINDS], {
    maxBuffer: 16 * 1024 * 1024,
  });
  if (!refs.trim()) return null;
  const head = await headOf(project);
  return createHash('sha256').update(`${head}${refs}`).digest('hex');
}

/** Empty while the checked out branch has no commit: a bundle cannot name it then. */
const headOf = (project: CodeProject) =>
  runGit(project.path, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']).catch(() => '');

/** Makes the bundle, hands it to `use` and removes it again. */
export async function withBundle(
  workspacesDir: string,
  project: CodeProject,
  use: (bundle: Pick<OpenedFile, 'size'> & { file: string }) => Promise<void>,
): Promise<void> {
  const partial = path.join(project.path, PARTIAL);
  const clear = () =>
    execFileChecked(
      systemCommand({ file: RUNNER_BIN.rm, args: ['-f', '--', partial, `${partial}.lock`], cwd: '/' }),
    );
  const counted = await runGit(project.path, ['count-objects', '-v']);
  const kib = ['size', 'size-pack'].reduce(
    (sum, key) => sum + Number(new RegExp(`^${key}: (\\d+)$`, 'm').exec(counted)?.[1] ?? 0),
    0,
  );
  if ((await freeBytes(project.path)) - kib * 1024 < MIN_FREE_BYTES)
    throw new Error('the server has too little free space for it');
  await clear();
  try {
    const head = (await headOf(project)) ? ['HEAD'] : [];
    await runGit(
      project.path,
      ['bundle', 'create', '--quiet', partial, ...head, '--branches', '--tags'],
      { timeout: BUNDLE_TIMEOUT_MS },
    );
    const opened = await openFileUnder(workspacesDir, project.path, PARTIAL);
    try {
      // By its descriptor: the name could lead elsewhere by now.
      await use({ file: `/proc/self/fd/${opened.handle.fd}`, size: opened.size });
    } finally {
      await opened.handle.close();
    }
  } finally {
    await clear().catch(() => undefined);
  }
}
