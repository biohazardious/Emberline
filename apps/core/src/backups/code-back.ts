/**
 * Gets a project's code and Git history back from its copy in the second place: into the project
 * that lost its folder, or as a new project where there is none any more.
 */
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import type { CodeCopies, CodeCopy } from '@emberline/protocol';
import { eq } from 'drizzle-orm';
import { tellChanged } from '../changes.js';
import { execFileChecked, RUNNER_BIN, systemCommand } from '../command-exec.js';
import type { Db } from '../db/index.js';
import { readProjectFolder } from '../db/project-settings.js';
import { projects } from '../db/schema.js';
import { freeBytes, isDiskFull, MIN_FREE_BYTES } from '../disk.js';
import { conflict, notFound } from '../errors.js';
import { addFolderProject } from '../factory/folder-project.js';
import { execGitFile } from '../git-exec.js';
import { createExclusiveFile } from '../outputs/safe-fs.js';
import { bundleName } from './code.js';
import type { SecondPlace, StoredBundle } from './second-place.js';

const TIMEOUT_MS = 30 * 60_000;
const NAME = /^emberline-code-(.+)-[0-9a-f]{8}\.bundle$/;

export class CodeBack {
  private working: string | null = null;
  private last: CodeCopies['last'] = null;

  constructor(
    private readonly db: Db,
    private readonly second: SecondPlace,
    private readonly workspacesDir: string,
  ) {}

  async list(): Promise<CodeCopies> {
    const copies = (await this.second.bundles()).map((bundle) => this.describe(bundle));
    return { copies, working: this.working, last: this.last };
  }

  private describe({ name, sizeBytes, at }: StoredBundle): CodeCopy {
    const row = this.db
      .select()
      .from(projects)
      .all()
      .find((project) => bundleName(project) === name);
    return {
      name,
      sizeBytes,
      at,
      project: row?.name ?? NAME.exec(name)?.[1] ?? name,
      state: !row ? 'deleted' : readProjectFolder(this.db, row) === 'missing' ? 'missing' : 'here',
    };
  }

  /** Starts it and answers at once: a large copy takes its time. `as`: the new project, where one is made. */
  async start(name: string, as: { name: string; slug: string } | null): Promise<void> {
    if (this.working) throw conflict('Another copy is being brought back. Wait until it is done.');
    // Taken before the first await, so that two of them never run.
    this.working = name;
    try {
      const bundle = (await this.second.bundles()).find((b) => b.name === name);
      if (!bundle) throw notFound('This copy is not in the second place any more.');
      const { state } = this.describe(bundle);
      if (state === 'here') throw conflict('This project has its folder. Its copy is not needed.');
      const row =
        state === 'missing'
          ? this.db
              .select()
              .from(projects)
              .all()
              .find((project) => bundleName(project) === name)!
          : null;
      if (!row && !as) throw conflict('Give the new project a name.');
      const target = row?.path ?? path.join(this.workspacesDir, as!.slug);
      if (!row) this.assertFree(as!.slug, target);
      // The copy and what is made of it.
      if ((await freeBytes(this.workspacesDir)) - 3 * bundle.sizeBytes < MIN_FREE_BYTES)
        throw conflict('The server has too little free space for it.');
      this.last = null;
      void this.bring(bundle, target, row?.defaultBranch ?? null)
        .then((branch) => {
          const id = row ? this.found(row.id, branch) : this.added(as!, target, branch);
          this.last = { projectId: id, project: row?.name ?? as!.name, error: null };
        })
        .catch((error: unknown) => {
          const message = isDiskFull(error) ? 'The server has no space left.' : (error as Error).message;
          this.last = { projectId: null, project: row?.name ?? as!.name, error: message };
        })
        .finally(() => (this.working = null));
    } catch (error) {
      this.working = null;
      throw error;
    }
  }

  private assertFree(slug: string, target: string): void {
    if (this.db.select().from(projects).where(eq(projects.slug, slug)).get())
      throw conflict('Another project has this name.', 'name_taken');
    if (existsSync(target))
      throw conflict(`There is a folder ${path.basename(target)} already.`, 'directory_exists');
  }

  private found(id: string, branch: string): string {
    this.db.update(projects).set({ defaultBranch: branch }).where(eq(projects.id, id)).run();
    tellChanged('projects');
    return id;
  }

  private added(as: { name: string; slug: string }, target: string, branch: string): string {
    this.assertNameFree(as.slug);
    return addFolderProject(this.db, { ...as, path: target, branch, appType: 'custom', description: '' }).id;
  }

  private assertNameFree(slug: string): void {
    if (this.db.select().from(projects).where(eq(projects.slug, slug)).get())
      throw conflict(`Another project took this name meanwhile. The code is in the folder ${slug}.`, 'name_taken');
  }

  /** Makes the folder beside its place and moves it there once it is whole. Answers with its branch. */
  private async bring(bundle: StoredBundle, target: string, wanted: string | null): Promise<string> {
    // Hidden: folders like it are never offered as a project.
    const work = path.join(await realpath(this.workspacesDir), `.code-back-${randomUUID()}`);
    const repo = path.join(work, 'repo');
    await mkdir(repo, { recursive: true });
    try {
      const file = await createExclusiveFile(work, 'code.bundle');
      try {
        await this.second.read(bundle, file.createWriteStream());
      } finally {
        // The stream closes it when it ends; one that never began does not.
        await file.close().catch(() => undefined);
      }
      const git = async (...args: string[]) =>
        (await execGitFile(args, { cwd: repo, timeout: TIMEOUT_MS })).stdout;
      const source = path.join(work, 'code.bundle');
      const heads = (await git('bundle', 'list-heads', source))
        .split('\n')
        .map((line) => line.trim().split(' '))
        .filter((parts): parts is [string, string] => parts.length === 2);
      const branch = branchOf(heads, wanted);
      if (!branch) throw conflict('The copy holds no branch.');
      await git('init', '-q', '-b', branch);
      await git('fetch', '-q', '--update-head-ok', source, '+refs/heads/*:refs/heads/*', '+refs/tags/*:refs/tags/*');
      await git('reset', '-q', '--hard', `refs/heads/${branch}`);
      const url = this.db.select().from(projects).where(eq(projects.path, target)).get()?.repoUrl;
      if (url) await git('remote', 'add', '--', 'origin', url);
      // -T: beside an existing folder nothing is put, and never into it.
      await execFileChecked(
        systemCommand({
          file: RUNNER_BIN.sh,
          args: ['-c', '[ ! -e "$1" ] && exec mv -T -- "$0" "$1"', repo, target],
          cwd: '/',
        }),
      );
      return branch;
    } finally {
      await execFileChecked(
        systemCommand({ file: RUNNER_BIN.rm, args: ['-rf', '--', work], cwd: '/' }),
      ).catch(() => undefined);
    }
  }
}

/** The project's own branch, else the one that was checked out, which a bundle names only by its commit. */
function branchOf(heads: readonly [string, string][], wanted: string | null): string | null {
  const names = (sha?: string) =>
    heads
      .filter(([at, ref]) => ref.startsWith('refs/heads/') && (!sha || at === sha))
      .map(([, ref]) => ref.slice('refs/heads/'.length));
  const usual = (of: string[]) => of.find((b) => b === 'main' || b === 'master') ?? of[0];
  if (wanted && names().includes(wanted)) return wanted;
  const head = heads.find(([, ref]) => ref === 'HEAD')?.[0];
  return usual(head ? names(head) : []) ?? usual(names()) ?? null;
}
