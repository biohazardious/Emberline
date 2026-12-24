/**
 * The explorer's operations on files and folders: create, rename, copy, move and delete, each with a
 * way back.
 *
 * Agents work in the same folders and can change them at any moment, so every step verifies the real
 * path of the folder it works in right before (see ../outputs/safe-fs.ts for what that leaves open),
 * never follows a link and never writes over something. What is deleted or replaced is moved to
 * `<workspacesDir>/.emberline-trash/<projectId>/<operation>/`, outside every repository, where it is
 * kept for a day. A copy is made there first, so nobody sees half of one. An operation that fails
 * halfway is taken back.
 */
import { randomUUID } from 'node:crypto';
import type { Stats } from 'node:fs';
import {
  lstat,
  mkdir,
  readdir,
  readlink,
  realpath,
  rename,
  rm,
  rmdir,
  statfs,
  symlink,
} from 'node:fs/promises';
import path from 'node:path';
import {
  isEmberlineDirPath,
  WORKTREE_CONFIG_CODES,
  WORKTREE_YML_EDIT_IN_SETTINGS,
  type WorkspaceFileOperation,
  type WorkspaceFileOperationResponse,
} from '@emberline/protocol';
import { badRequest, conflict, HttpError, notFound } from '../errors.js';
import { MIN_FREE_AFTER_COPY_BYTES } from '../outputs/archive.js';
import {
  copyBetweenHandles,
  createExclusiveFile,
  isMissing,
  openVerifiedFile,
  realDirUnder,
  SafeRoot,
} from '../outputs/safe-fs.js';
import { GIT_IS_PROTECTED, isGitPath } from './files.js';
import { withMainWorkspaceLock } from './merge.js';

export const TRASH_DIR_NAME = '.emberline-trash';
/** How long deleted files are kept, and how long an operation can be undone. */
export const TRASH_KEPT_MS = 24 * 60 * 60_000;
const SWEEP_EVERY_MS = 60 * 60_000;
/** A copy holds the workspace's lock, so merges wait for it: it must not take long. */
export const COPY_LIMITS = { bytes: 1024 ** 3, entries: 20_000 };

export interface FileTarget {
  projectId: string;
  targetId: string;
  workspacePath: string;
}

type Change = WorkspaceFileOperationResponse['changes'][number];

/** What was done, with paths relative to the workspace; undone in reverse order. */
type Step =
  | { kind: 'moved'; from: string; to: string }
  | { kind: 'trashed'; path: string; stored: string }
  | { kind: 'folder'; path: string }
  /** `stamp` tells whether something was written to it since, or into it. */
  | { kind: 'created'; path: string; stamp: string };

interface Done {
  target: FileTarget;
  steps: Step[];
  at: number;
}

interface CopyBudget {
  bytes: number;
  entries: number;
}

const dirOf = (rel: string) => (rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '');
const nameOf = (rel: string) => rel.slice(rel.lastIndexOf('/') + 1);
const join = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);
const isWithin = (rel: string, dir: string) => rel === dir || rel.startsWith(`${dir}/`);

/** The path as the listing writes it; refuses one that leaves the workspace or that is not the person's. */
function cleanPath(rel: string, { empty = false }: { empty?: boolean } = {}): string {
  const parts = rel.split('/').filter((part) => part !== '' && part !== '.');
  if (parts.length === 0 && !empty) throw badRequest('File path cannot be empty');
  if (parts.includes('..') || rel.includes('\0')) {
    throw badRequest('Path traversal outside workspace is forbidden');
  }
  if (parts.some((part) => Buffer.byteLength(part) > 255)) throw badRequest('This name is too long');
  const clean = parts.join('/');
  if (isGitPath(clean)) throw badRequest(GIT_IS_PROTECTED);
  if (parts[0] && isEmberlineDirPath(parts[0])) {
    throw conflict(WORKTREE_YML_EDIT_IN_SETTINGS, WORKTREE_CONFIG_CODES.editInSettings);
  }
  return clean;
}

/** Without what lies in a folder that is in the list too. */
function topmost(paths: readonly string[]): string[] {
  const all = new Set(paths);
  return [...all].filter((rel) => {
    for (let dir = dirOf(rel); dir; dir = dirOf(dir)) if (all.has(dir)) return false;
    return true;
  });
}

const entryAt = (abs: string) =>
  lstat(abs).catch((error: unknown) => {
    if (isMissing(error)) return null;
    throw error;
  });

const stampOf = (info: { size: number; mtimeMs: number; ino: number }) =>
  `${info.ino}:${info.size}:${info.mtimeMs}`;

/** A folder's stamp: how much is in it, and when something in it changed last. */
async function treeStamp(abs: string): Promise<string> {
  let count = 0;
  let newest = 0;
  const visit = async (at: string): Promise<void> => {
    const info = await lstat(at);
    count += 1;
    newest = Math.max(newest, info.mtimeMs);
    // More than a copy can have: it changed.
    if (!info.isDirectory() || count > COPY_LIMITS.entries) return;
    for (const name of await readdir(at)) await visit(path.join(at, name));
  };
  await visit(abs);
  return `${count}:${newest}`;
}

const stampAt = async (abs: string, info: Stats) => (info.isDirectory() ? treeStamp(abs) : stampOf(info));

/** Copies a file or a folder. Links are copied as links; git's data and special files are left out. */
async function copyTree(from: string, to: string, budget: CopyBudget): Promise<void> {
  const info = await lstat(from);
  budget.entries -= 1;
  if (info.isFile()) budget.bytes -= info.size;
  if (budget.entries < 0 || budget.bytes < 0) {
    throw badRequest('This is too much to copy here. Copy it in a terminal instead.');
  }
  if (info.isSymbolicLink()) {
    await symlink(await readlink(from), to);
  } else if (info.isDirectory()) {
    await mkdir(to);
    for (const name of await readdir(from)) {
      if (!isGitPath(name)) await copyTree(path.join(from, name), path.join(to, name), budget);
    }
  } else if (info.isFile()) {
    const source = await openVerifiedFile(from, from);
    try {
      const copy = await createExclusiveFile(path.dirname(to), path.basename(to));
      try {
        await copyBetweenHandles(source.handle, copy, source.size);
        await copy.chmod(info.mode & 0o777);
      } finally {
        await copy.close();
      }
    } finally {
      await source.handle.close();
    }
  }
}

/** One operation at work: its steps so far, and the ways to add one. */
class Work {
  readonly steps: Step[] = [];
  private stored = 0;

  constructor(
    private readonly root: string,
    private readonly trash: SafeRoot,
    private readonly trashRel: string,
  ) {}

  /** The real path of a folder of the workspace, reached without a link; null when it is not there. */
  private async folder(rel: string): Promise<string | null> {
    const abs = path.join(this.root, rel);
    let real: string;
    try {
      real = await realpath(abs);
    } catch (error) {
      if (isMissing(error)) return null;
      throw error;
    }
    if (real !== abs) throw badRequest('Path resolves outside the workspace through a symlink');
    return (await lstat(real)).isDirectory() ? real : null;
  }

  private async place(rel: string): Promise<string> {
    const dir = await this.folder(dirOf(rel));
    if (dir === null) throw notFound(`The folder ${dirOf(rel)} is not there any more`);
    return path.join(dir, nameOf(rel));
  }

  async find(rel: string) {
    const dir = await this.folder(dirOf(rel));
    return dir === null ? null : entryAt(path.join(dir, nameOf(rel)));
  }

  /** Where something of the workspace waits in the trash. */
  private async trashPlace(name: string): Promise<string> {
    const dir = await this.trash.realDir(this.trashRel, { create: true });
    return path.join(dir!, name);
  }

  /** The last look before a rename, which would write over a file. */
  private async free(rel: string): Promise<string> {
    const abs = await this.place(rel);
    if (await entryAt(abs)) throw conflict(`${rel} is already there`);
    return abs;
  }

  async makeFolder(rel: string): Promise<void> {
    const parts = rel.split('/');
    for (let i = 1; i <= parts.length; i++) {
      const dir = parts.slice(0, i).join('/');
      const there = await this.find(dir);
      if (there?.isDirectory()) continue;
      if (there) throw conflict(`${dir} is not a folder`);
      await mkdir(await this.place(dir));
      this.steps.push({ kind: 'folder', path: dir });
    }
  }

  async makeFile(rel: string): Promise<void> {
    if (await this.find(rel)) throw conflict(`${rel} is already there`);
    if (dirOf(rel)) await this.makeFolder(dirOf(rel));
    const abs = await this.place(rel);
    const file = await createExclusiveFile(path.dirname(abs), path.basename(abs));
    try {
      this.steps.push({ kind: 'created', path: rel, stamp: stampOf(await file.stat()) });
    } finally {
      await file.close();
    }
  }

  async move(from: string, to: string): Promise<void> {
    await rename(await this.place(from), await this.free(to));
    this.steps.push({ kind: 'moved', from, to });
  }

  async copy(from: string, to: string, budget: CopyBudget): Promise<void> {
    const staged = await this.trashPlace(`copy-${this.stored++}`);
    const source = await this.place(from);
    try {
      await copyTree(source, staged, budget);
    } catch (error) {
      await rm(staged, { recursive: true, force: true }).catch(() => undefined);
      throw error;
    }
    const info = await entryAt(staged);
    if (!info) throw badRequest(`${from} is not a file or a folder`);
    const stamp = await stampAt(staged, info);
    await rename(staged, await this.free(to));
    this.steps.push({ kind: 'created', path: to, stamp });
  }

  async discard(rel: string): Promise<void> {
    const stored = `${this.stored++}`;
    await rename(await this.place(rel), await this.trashPlace(stored));
    this.steps.push({ kind: 'trashed', path: rel, stored });
  }

  /** Takes one step back; false when what is there now has to stay. */
  async back(step: Step): Promise<boolean> {
    switch (step.kind) {
      case 'folder': {
        // Only an empty one: what came into it since is not this operation's.
        await rmdir(await this.place(step.path)).catch(() => undefined);
        return true;
      }
      case 'created': {
        const info = await this.find(step.path);
        if (!info) return true;
        const abs = await this.place(step.path);
        if ((await stampAt(abs, info)) !== step.stamp) return false;
        await rename(abs, await this.trashPlace(`undone-${randomUUID()}`));
        return true;
      }
      case 'moved': {
        if (!(await this.find(step.to)) || (await this.find(step.from))) return false;
        if (dirOf(step.from)) await this.makeFolder(dirOf(step.from));
        await rename(await this.place(step.to), await this.free(step.from));
        return true;
      }
      case 'trashed': {
        const stored = await this.trashPlace(step.stored);
        if (!(await entryAt(stored)) || (await this.find(step.path))) return false;
        if (dirOf(step.path)) await this.makeFolder(dirOf(step.path));
        await rename(stored, await this.free(step.path));
        return true;
      }
    }
  }
}

const changeOf = (step: Step): Change[] => {
  if (step.kind === 'moved') return [{ from: step.from, to: step.to }];
  if (step.kind === 'trashed') return [{ from: step.path, to: null }];
  return [{ from: null, to: step.path }];
};

export class FileOperations {
  private readonly trash: SafeRoot;
  /** What can be undone, by operation; the newest last. */
  private readonly done = new Map<string, Done>();
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly workspacesDir: string) {
    this.trash = new SafeRoot(workspacesDir, TRASH_DIR_NAME);
  }

  /** Keeps the trash to a day, also when nobody works on files any more. */
  start(): void {
    const sweep = () => void this.sweep().catch(() => undefined);
    sweep();
    this.timer = setInterval(sweep, SWEEP_EVERY_MS);
    this.timer.unref();
  }

  stop(): void {
    clearInterval(this.timer);
  }

  async apply(
    target: FileTarget,
    operation: WorkspaceFileOperation,
  ): Promise<WorkspaceFileOperationResponse> {
    return this.locked(target, async (root) => {
      await this.sweep().catch(() => undefined);
      const id = `${Date.now()}-${randomUUID()}`;
      const work = new Work(root, this.trash, `${target.projectId}/${id}`);
      try {
        const conflicts = await this.run(work, operation);
        if (conflicts.length > 0) {
          return { targetId: target.targetId, changes: [], conflicts, left: [], undoId: null };
        }
      } catch (error) {
        for (const step of [...work.steps].reverse()) await work.back(step).catch(() => false);
        throw error;
      }
      const { steps } = work;
      if (steps.length > 0) this.done.set(id, { target, steps, at: Date.now() });
      return {
        targetId: target.targetId,
        changes: steps.flatMap(changeOf),
        conflicts: [],
        left: [],
        undoId: steps.length > 0 ? id : null,
      };
    });
  }

  async undo(target: FileTarget, undoId: string): Promise<WorkspaceFileOperationResponse> {
    return this.locked(target, async (root) => {
      const done = this.done.get(undoId);
      const same =
        done?.target.projectId === target.projectId && done.target.workspacePath === target.workspacePath;
      if (!done || !same || done.at < Date.now() - TRASH_KEPT_MS) {
        throw notFound('This change can no longer be undone');
      }
      const work = new Work(root, this.trash, `${target.projectId}/${undoId}`);
      const changes: Change[] = [];
      const kept: Step[] = [];
      for (const step of [...done.steps].reverse()) {
        if (await work.back(step).catch(() => false)) {
          // A folder it made may have stayed, with what came into it.
          if (step.kind !== 'folder') {
            changes.push(...changeOf(step).map(({ from, to }) => ({ from: to, to: from })));
          }
        } else kept.unshift(step);
      }
      // What stayed can be tried again, once its place is free.
      if (kept.length > 0) done.steps = kept;
      else this.done.delete(undoId);
      return {
        targetId: target.targetId,
        changes,
        conflicts: [],
        left: kept.map((step) => (step.kind === 'moved' ? step.to : step.path)),
        undoId: kept.length > 0 ? undoId : null,
      };
    });
  }

  /** A deleted project's trash goes with it. */
  async removeProject(projectId: string): Promise<void> {
    for (const [id, { target }] of this.done) if (target.projectId === projectId) this.done.delete(id);
    await this.trash.removeTree(projectId);
  }

  /** Empties the trash of what was kept long enough. */
  async sweep(now = Date.now()): Promise<void> {
    const tooOld = (id: string) => !(Number.parseInt(id, 10) > now - TRASH_KEPT_MS);
    for (const id of this.done.keys()) if (tooOld(id)) this.done.delete(id);
    if (!(await this.trash.rootIsRealDir())) return;
    for (const projectId of await readdir(this.trash.root)) {
      const dir = await this.trash.realDir(projectId).catch(() => null);
      if (!dir) continue;
      for (const id of await readdir(dir)) {
        // Files that a container left there may refuse to go; the rest does.
        if (tooOld(id)) await this.trash.removeTree(`${projectId}/${id}`).catch(() => undefined);
      }
      await this.trash.removeEmptyDir(projectId).catch(() => false);
    }
  }

  /** No merge, and no other operation, works in the same folder meanwhile. */
  private locked<T>({ workspacePath }: FileTarget, fn: (root: string) => Promise<T>): Promise<T> {
    return withMainWorkspaceLock(workspacePath, async () => {
      try {
        const root = await realDirUnder(this.workspacesDir, workspacePath);
        if (root === null) throw notFound('These files are not there any more');
        return await fn(root);
      } catch (error) {
        if (error instanceof HttpError) throw error;
        throw badRequest((error as Error).message);
      }
    });
  }

  /** Does the operation, or changes nothing and returns the paths that are taken. */
  private async run(work: Work, operation: WorkspaceFileOperation): Promise<string[]> {
    switch (operation.action) {
      case 'create': {
        const rel = cleanPath(operation.path);
        if (operation.kind === 'file') await work.makeFile(rel);
        else if (await work.find(rel)) throw conflict(`${rel} is already there`);
        else await work.makeFolder(rel);
        return [];
      }
      case 'rename': {
        const from = cleanPath(operation.path);
        const { name } = operation;
        if (name.includes('/') || name === '.' || name === '..') {
          throw badRequest('A name cannot contain a slash');
        }
        const to = cleanPath(join(dirOf(from), name));
        await this.present(work, [from]);
        if (to !== from) await work.move(from, to);
        return [];
      }
      case 'delete': {
        const paths = topmost(operation.paths.map((rel) => cleanPath(rel)));
        await this.present(work, paths);
        for (const rel of paths) await work.discard(rel);
        return [];
      }
      default:
        return this.transfer(work, operation);
    }
  }

  private async present(work: Work, paths: readonly string[]): Promise<void> {
    for (const rel of paths) if (!(await work.find(rel))) throw notFound(`${rel} is not there any more`);
  }

  private async transfer(
    work: Work,
    operation: Extract<WorkspaceFileOperation, { action: 'copy' | 'move' }>,
  ): Promise<string[]> {
    const { action, onConflict = 'ask' } = operation;
    const to = operation.to === null ? null : cleanPath(operation.to, { empty: true });
    const paths = topmost(operation.paths.map((rel) => cleanPath(rel)));
    await this.present(work, paths);
    if (to !== null && paths.some((rel) => isWithin(to, rel)))
      throw conflict('A folder cannot go into itself');
    const folder = to ? await work.find(to) : null;
    if (folder && !folder.isDirectory()) throw conflict(`${to} is not a folder`);

    // What stays where it is keeps its name, and two things of one name never replace each other.
    const moving = action === 'move' ? paths.filter((rel) => to !== null && dirOf(rel) !== to) : paths;
    if (moving.length === 0) throw conflict('They are already in this folder');
    const claimed = new Set(paths.filter((rel) => !moving.includes(rel)));
    const plan: { from: string; to: string; replaces: boolean }[] = [];
    const conflicts: string[] = [];
    const add = (from: string, goal: string, replaces = false) => {
      plan.push({ from, to: goal, replaces });
      claimed.add(goal);
    };
    for (const from of moving) {
      const wanted = to === null ? from : join(to, nameOf(from));
      const itself = wanted === from;
      const taken = claimed.has(wanted) || (await work.find(wanted)) !== null;
      if (!taken) add(from, wanted);
      else if (onConflict === 'ask' && !itself) conflicts.push(wanted);
      else if (onConflict === 'skip' && !itself) continue;
      else if (onConflict === 'replace' && !itself && !claimed.has(wanted)) {
        if (paths.some((rel) => isWithin(rel, wanted))) {
          throw conflict(`${wanted} cannot be replaced by something inside it`);
        }
        add(from, wanted, true);
      } else add(from, await this.freeName(work, wanted, claimed));
    }
    if (conflicts.length > 0) return conflicts;

    if (to && !folder) await work.makeFolder(to);
    const budget = action === 'copy' ? await this.copyBudget() : null;
    for (const item of plan) {
      if (item.replaces) await work.discard(item.to);
      if (budget) await work.copy(item.from, item.to, budget);
      else await work.move(item.from, item.to);
    }
    return [];
  }

  /** `notes.md` becomes `notes-copy.md`, then `notes-copy-2.md`. */
  private async freeName(work: Work, wanted: string, claimed: ReadonlySet<string>): Promise<string> {
    const isFolder = (await work.find(wanted))?.isDirectory() ?? false;
    const { name, ext } = path.posix.parse(nameOf(wanted));
    const [stem, end] = isFolder ? [`${name}${ext}`, ''] : [name, ext];
    for (let n = 1; ; n++) {
      const rel = join(dirOf(wanted), `${stem}-copy${n > 1 ? `-${n}` : ''}${end}`);
      if (!claimed.has(rel) && !(await work.find(rel))) return cleanPath(rel);
    }
  }

  private async copyBudget(): Promise<CopyBudget> {
    const disk = await statfs(this.workspacesDir);
    const free = disk.bavail * disk.bsize - MIN_FREE_AFTER_COPY_BYTES;
    if (free <= 0) throw badRequest('The disk is almost full, so nothing was copied');
    return { bytes: Math.min(COPY_LIMITS.bytes, free), entries: COPY_LIMITS.entries };
  }
}
