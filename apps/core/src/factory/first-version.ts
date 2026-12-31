/**
 * Version history for a folder that has none: what its first saved version would take in, and making
 * it. Git's own data is built beside the folder and moved in once the version is saved, so a folder
 * never has half of one.
 */
import { createHash, randomUUID } from 'node:crypto';
import { lstat } from 'node:fs/promises';
import path from 'node:path';
import type { CommitIdentity, FirstVersion } from '@emberline/protocol';
import { execFileChecked, RUNNER_BIN, systemCommand, withInput } from '../command-exec.js';
import { freeBytes, MIN_FREE_BYTES } from '../disk.js';
import { conflict } from '../errors.js';
import { execGitFile } from '../git-exec.js';
import { openFileUnder } from '../outputs/safe-fs.js';
import { SECRET_PATTERNS } from '../secrets/patterns.js';
import { gitIdentityArgs } from './commit-identity.js';
import { isForbiddenSecretFile } from './slop-guard.js';

const BRANCH = 'main';
/** What tools make and can make again, for a folder whose own rules do not name it. */
const MADE_BY_TOOLS = [
  'node_modules/',
  '.venv/',
  'venv/',
  '__pycache__/',
  '.next/',
  '.DS_Store',
  'Thumbs.db',
];
const NAMES_SHOWN = 500;
/** How many files are looked into for keys, and the largest of them. */
const FILES_READ = 5000;
const READ_MAX_BYTES = 512 * 1024;
const TIMEOUT_MS = 10 * 60_000;
const MAX_LIST_BYTES = 64 * 1024 * 1024;

/** A path as an ignore rule that means this path only. */
const ruleFor = (file: string) =>
  `/${file.replace(/[\\*?[\]]/g, '\\$&').replace(/ +$/, (s) => '\\ '.repeat(s.length))}`;

/** Git data outside the folder, removed again unless it was moved away. */
async function withGitData<T>(
  workspacesDir: string,
  dir: string,
  use: (git: (args: string[]) => Promise<string>, gitDir: string) => Promise<T>,
): Promise<T> {
  // Hidden: folders like it are never offered as a project.
  const gitDir = path.join(workspacesDir, `.first-version-${randomUUID()}`);
  const git = async (args: string[]) =>
    (
      await execGitFile(args, {
        cwd: dir,
        env: { GIT_DIR: gitDir, GIT_WORK_TREE: dir },
        timeout: TIMEOUT_MS,
        maxBuffer: MAX_LIST_BYTES,
      })
    ).stdout;
  try {
    await git(['init', '-q', '-b', BRANCH]);
    return await use(git, gitDir);
  } finally {
    await execFileChecked(
      systemCommand({ file: RUNNER_BIN.rm, args: ['-rf', '--', gitDir], cwd: '/' }),
    ).catch(() => undefined);
  }
}

interface Found {
  files: string[];
  /** Files with keys and passwords, and folders with a history of their own. */
  leftOut: string[];
}

async function filesOf(git: (args: string[]) => Promise<string>): Promise<Found> {
  const listed = await git([
    'ls-files',
    '-z',
    '--others',
    '--exclude-standard',
    ...MADE_BY_TOOLS.flatMap((rule) => ['-x', rule]),
  ]);
  const files: string[] = [];
  const leftOut: string[] = [];
  for (const file of listed.split('\0').filter(Boolean).sort())
    (file.endsWith('/') || isForbiddenSecretFile(file) ? leftOut : files).push(file);
  return { files, leftOut };
}

async function holdsKey(workspacesDir: string, dir: string, file: string): Promise<boolean> {
  const opened = await openFileUnder(workspacesDir, dir, file).catch(() => null);
  if (!opened) return false;
  try {
    if (opened.size > READ_MAX_BYTES) return false;
    const text = (await opened.handle.readFile()).toString('utf8');
    return !text.includes('\0') && SECRET_PATTERNS.some(({ regex }) => regex.test(text));
  } catch {
    return false;
  } finally {
    await opened.handle.close().catch(() => undefined);
  }
}

const seenOf = (found: Found) => createHash('sha256').update(JSON.stringify(found)).digest('hex');

async function sizeOf(dir: string, files: readonly string[]): Promise<number> {
  let bytes = 0;
  for (const file of files) bytes += (await lstat(path.join(dir, file)).catch(() => null))?.size ?? 0;
  return bytes;
}

async function look(workspacesDir: string, dir: string, found: Found): Promise<FirstVersion> {
  const withKeys: string[] = [];
  for (const file of found.files.slice(0, FILES_READ))
    if (await holdsKey(workspacesDir, dir, file)) withKeys.push(file);
  return {
    files: found.files.slice(0, NAMES_SHOWN),
    fileCount: found.files.length,
    bytes: await sizeOf(dir, found.files),
    leftOut: found.leftOut.slice(0, NAMES_SHOWN),
    withKeys: withKeys.slice(0, NAMES_SHOWN),
    seen: seenOf(found),
  };
}

async function assertNoHistory(dir: string): Promise<void> {
  if (await lstat(path.join(dir, '.git')).catch(() => null))
    throw conflict('This folder has a version history already.');
}

/** What the first version of `dir` would take in. Leaves the folder as it is. */
export async function previewFirstVersion(workspacesDir: string, dir: string): Promise<FirstVersion> {
  await assertNoHistory(dir);
  return withGitData(workspacesDir, dir, async (git) => look(workspacesDir, dir, await filesOf(git)));
}

/** Saves the first version with what the person saw; `seen` from {@link previewFirstVersion}. */
export async function makeFirstVersion(
  workspacesDir: string,
  dir: string,
  seen: string,
  identity: CommitIdentity,
): Promise<void> {
  await assertNoHistory(dir);
  await withGitData(workspacesDir, dir, async (git, gitDir) => {
    const found = await filesOf(git);
    if (seenOf(found) !== seen)
      throw conflict('The files in this folder have changed since. Look at the list again.', 'files_changed');
    if ((await freeBytes(workspacesDir)) - (await sizeOf(dir, found.files)) < MIN_FREE_BYTES)
      throw conflict('The server has too little free space for it.');
    // Kept as this folder's own rules: later versions leave the same files out.
    const rules = [...MADE_BY_TOOLS, ...found.leftOut.map(ruleFor)].join('\n');
    await execFileChecked(
      withInput(
        systemCommand({ file: RUNNER_BIN.sh, args: [path.join(gitDir, 'info', 'exclude')], cwd: '/' }),
        rules,
        'cat > "$1"',
      ),
    );
    await git(['add', '-A']);
    await git([
      ...gitIdentityArgs(identity),
      'commit',
      '-q',
      '--allow-empty',
      '-m',
      'chore: first saved version',
    ]);
    await git(['config', '--unset-all', 'core.worktree']).catch(() => undefined);
    await git(['config', 'core.bare', 'false']);
    // -T: into nothing else, should a .git have appeared meanwhile.
    await assertNoHistory(dir);
    await execFileChecked(
      systemCommand({
        file: RUNNER_BIN.sh,
        args: ['-c', 'exec mv -T -- "$0" "$1"', gitDir, path.join(dir, '.git')],
        cwd: '/',
      }),
    );
  });
}
