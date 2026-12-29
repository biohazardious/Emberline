/**
 * Finds what a run built in its worktree: the files a person installs, runs or flashes.
 *
 * Three ways, because projects of every kind build to folders of their own:
 * - the folder `.emberline/builds/`, where agents copy finished files to. Whatever lies in it counts;
 * - anywhere else, files with the extension of a deliverable (`.apk`, `.exe`, `.deb`, ...);
 * - anywhere else, programs without one, recognised by their content (./program-file.ts). So a build
 *   is found when an agent forgets the folder, or when a person runs it by hand.
 */
import { existsSync } from 'node:fs';
import { type FileHandle, readdir, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import type { RunBuildOutput } from '@emberline/protocol';
import { execGitFile } from '../git-exec.js';
import { PROGRAM_HEADER_BYTES, programPlatform } from './program-file.js';
import { openVerifiedFile } from './safe-fs.js';

/** Where agents copy finished files to, in every project; never committed (EMBERLINE_SCRATCH_PATHS). */
export const BUILDS_DIR = '.emberline/builds';

/** Deliverables people install or flash, by extension (lowercase). */
const BUILD_OUTPUT_EXTENSIONS = new Set([
  '.apk',
  '.aab',
  '.ipa',
  '.appimage',
  '.deb',
  '.rpm',
  '.snap',
  '.flatpak',
  '.exe',
  '.msi',
  '.dmg',
  '.pkg',
  '.elf',
  '.hex',
  '.uf2',
]);
/** `.bin` is too generic on its own; it counts inside build output directories (firmware images). */
const FIRMWARE_BIN_DIR = /(^|\/)(\.pio\/build|build|firmware|out|dist)\//;
/** Dependency, cache and intermediate directories: never deliverables, and often huge. */
const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  '.pnpm-store',
  '.gradle',
  'intermediates',
  'tmp',
  'generated',
  'kotlin',
  '.dart_tool',
  '.pub-cache',
  'Pods',
  '.venv',
  'venv',
  '__pycache__',
  '.next',
  '.turbo',
  '.cache',
  'libdeps',
  'deps',
  'incremental',
  '.fingerprint',
  'CMakeFiles',
]);
/**
 * Where programs without an extension are somebody else's, or only a step of the build: hidden
 * folders (downloaded tools), vendored code, .NET's `obj`, and apps that come as a whole folder.
 */
const NO_PROGRAMS_IN = /(^|\/)(\.[^/]+|obj|vendor|third_party|testdata|[^/]*-unpacked)\//;
/** Libraries, objects, Go's test programs and cargo's build scripts. */
const NOT_A_DELIVERABLE = /(\.so(\.[\d.]+)?|\.dylib|\.node|\.o|\.a|\.test)$|^build[-_]script/i;
/** An extension that means a kind of file; `tool-1.2`, `app.x86_64` and `app_linux.arm64` have none. */
const REAL_EXTENSION = /^\.[a-z]+$/i;
const MAX_OUTPUTS = 50;
const MAX_DIRS = 5000;

interface Found {
  rel: string;
  size: number;
  mtime: Date;
  platform: string | null;
  /** Recognised by its content alone. */
  guessed: boolean;
}

/** True for a file directly in `.emberline/builds/`, where every kind of file counts. */
export function isInBuildsDir(rel: string): boolean {
  return path.posix.dirname(rel) === BUILDS_DIR && !path.posix.basename(rel).startsWith('.');
}

function hasDeliverableName(rel: string): boolean {
  const ext = path.extname(rel).toLowerCase();
  return BUILD_OUTPUT_EXTENSIONS.has(ext) || (ext === '.bin' && FIRMWARE_BIN_DIR.test(rel));
}

/** Whether a file is worth a look inside, going by its place and name. `siblings`: its folder. */
function mayBeProgram(rel: string, siblings: ReadonlySet<string>): boolean {
  const name = path.posix.basename(rel);
  const place = rel.startsWith(`${BUILDS_DIR}/`) ? rel.slice(BUILDS_DIR.length + 1) : rel;
  if (REAL_EXTENSION.test(path.extname(name)) || NOT_A_DELIVERABLE.test(name)) return false;
  if (NO_PROGRAMS_IN.test(place)) return false;
  // Useless without the files beside them: .NET's starter of a .dll, and a Flutter app's program.
  if (siblings.has(`${name}.dll`)) return false;
  return !(path.posix.basename(path.posix.dirname(rel)) === 'bundle' && siblings.has('lib'));
}

/** The platform of a program, read without following a link an agent may have put there. */
async function platformOf(realRoot: string, rel: string): Promise<string | null> {
  const abs = path.join(realRoot, rel);
  let handle: FileHandle | undefined;
  try {
    ({ handle } = await openVerifiedFile(abs, abs));
    const header = Buffer.alloc(PROGRAM_HEADER_BYTES);
    const { bytesRead } = await handle.read(header, 0, header.length, 0);
    return programPlatform(header.subarray(0, bytesRead));
  } catch {
    return null; // Gone or replaced meanwhile, or not readable: nothing to offer.
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

/** The files of `rels` that git tracks. */
async function trackedFiles(worktreePath: string, rels: string[]): Promise<Set<string>> {
  if (rels.length === 0 || !existsSync(path.join(worktreePath, '.git'))) return new Set();
  const { stdout } = await execGitFile(
    ['-C', worktreePath, '--literal-pathspecs', 'ls-files', '-z', '--', ...rels],
    { timeout: 30_000, maxBuffer: 16 * 1024 * 1024 },
  ).catch(() => ({ stdout: '' }));
  return new Set(stdout.split('\0').filter(Boolean));
}

/**
 * What a run built, newest first, including files in git-ignored build directories that a merge never
 * carries to the main workspace. When there is too much, the builds folder goes first. Read-only: it
 * walks the worktree, reads the first bytes of what may be a program, and asks git what is tracked.
 */
export async function listBuildOutputs(worktreePath: string): Promise<RunBuildOutput[]> {
  const realRoot = await realpath(worktreePath).catch(() => null);
  if (!realRoot) return [];
  const found: Found[] = [];
  // The builds folder first, so that a huge project never hides it behind the limit.
  const queue: string[] = [BUILDS_DIR, ''];
  let visited = 0;
  while (queue.length > 0 && visited < MAX_DIRS) {
    const relDir = queue.shift() as string;
    visited += 1;
    const entries = await readdir(path.join(realRoot, relDir), { withFileTypes: true }).catch(() => []);
    const siblings = new Set(entries.map((e) => e.name));
    for (const entry of entries) {
      const rel = relDir ? `${relDir}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name) && rel !== BUILDS_DIR) queue.push(rel);
        continue;
      }
      if (!entry.isFile()) continue;
      const named = isInBuildsDir(rel) || hasDeliverableName(rel);
      if (!named && !mayBeProgram(rel, siblings)) continue;
      const info = await stat(path.join(realRoot, rel)).catch(() => null);
      if (!info || (!named && (info.mode & 0o111) === 0)) continue;
      const platform = await platformOf(realRoot, rel);
      if (named || platform)
        found.push({ rel, size: info.size, mtime: info.mtime, platform, guessed: !named });
    }
  }
  const newestFirst = (a: Found, b: Found) => b.mtime.getTime() - a.mtime.getTime();
  found.sort((a, b) => Number(isInBuildsDir(b.rel)) - Number(isInBuildsDir(a.rel)) || newestFirst(a, b));
  // Twice the limit, because committed tools are dropped below.
  const candidates = found.slice(0, MAX_OUTPUTS * 2);
  const tracked = await trackedFiles(
    worktreePath,
    candidates.map((o) => o.rel),
  );
  return (
    candidates
      // A program in the repository is a tool of the project, not something this run built.
      .filter((o) => !(o.guessed && tracked.has(o.rel)))
      .slice(0, MAX_OUTPUTS)
      .sort(newestFirst)
      .map((o) => ({
        path: o.rel,
        name: path.basename(o.rel),
        sizeBytes: o.size,
        mtime: o.mtime.toISOString(),
        tracked: tracked.has(o.rel),
        platform: o.platform,
      }))
  );
}
