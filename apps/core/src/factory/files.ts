/** Code explorer: symlink-safe listing, reading, uploading, editing and deleting workspace files. */
import { createHash } from 'node:crypto';
import { constants as fsConstants, existsSync } from 'node:fs';
import { lstat, mkdir, open, readdir, realpath, rm, stat, unlink } from 'node:fs/promises';
import path from 'node:path';
import type { Readable } from 'node:stream';
import {
  ADOPT_FILE_PATHS,
  FILE_CHANGED_CODES,
  type UploadWorkspaceFilesBody,
  type UploadWorkspaceFileItem,
  type UploadWorkspaceFilesResponse,
  type WorkspaceFileContentResponse,
  type WorkspaceFileEntry,
  type WorkspaceTextHit,
  type WorkspaceTextSearchResponse,
} from '@emberline/protocol';
import { conflict } from '../errors.js';
import {
  createExclusiveFile,
  fdPath,
  isMissing,
  type OpenedFile,
  openVerifiedFile,
  realWorkspace,
  streamOpenedFile,
} from '../outputs/safe-fs.js';

// --- F8: VS Code-like Code Explorer & File Editor ---------------------------

const EXPLORER_IGNORED = new Set([
  '.git',
  'node_modules',
  '.emberline',
  '.turbo',
  '.next',
  'coverage',
  '.gradle',
  'intermediates',
  '__pycache__',
  '.venv',
  '.pytest_cache',
  '.mypy_cache',
  '.cache',
]);

const KNOWN_BINARY_EXTENSIONS = new Set([
  '.apk',
  '.aab',
  '.ipa',
  '.exe',
  '.dll',
  '.so',
  '.dylib',
  '.bin',
  '.elf',
  '.uf2',
  '.hex',
  '.img',
  '.iso',
  '.zip',
  '.tar',
  '.gz',
  '.tgz',
  '.bz2',
  '.xz',
  '.7z',
  '.rar',
  '.jar',
  '.war',
  '.class',
  '.dex',
  '.wasm',
  '.pdf',
  '.doc',
  '.docx',
  '.xls',
  '.xlsx',
  '.ppt',
  '.pptx',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.ico',
  '.bmp',
  '.tiff',
  '.avif',
  '.mp3',
  '.wav',
  '.ogg',
  '.flac',
  '.m4a',
  '.aac',
  '.mp4',
  '.webm',
  '.mov',
  '.avi',
  '.mkv',
  '.woff',
  '.woff2',
  '.ttf',
  '.otf',
  '.eot',
  '.sqlite',
  '.sqlite3',
  '.db',
  '.keystore',
  '.jks',
  '.p12',
  '.pfx',
  '.pyc',
  '.pyo',
  '.o',
  '.a',
  '.lib',
]);

/** What a file is, by its name. */
export const mimeTypeOf = (name: string): string =>
  DOWNLOAD_MIME_BY_EXT[path.extname(name).toLowerCase()] ?? 'application/octet-stream';

const DOWNLOAD_MIME_BY_EXT: Record<string, string> = {
  '.apk': 'application/vnd.android.package-archive',
  '.aab': 'application/octet-stream',
  '.ipa': 'application/octet-stream',
  '.zip': 'application/zip',
  '.tar': 'application/x-tar',
  '.gz': 'application/gzip',
  '.tgz': 'application/gzip',
  '.7z': 'application/x-7z-compressed',
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.bmp': 'image/bmp',
  '.avif': 'image/avif',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.wasm': 'application/wasm',
  '.json': 'application/json; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};

function resolveSafeWorkspaceFile(workspacePath: string, relPath: string): string {
  const cleanRel = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!cleanRel) throw new Error('File path cannot be empty');
  const absRoot = path.resolve(workspacePath);
  const resolved = path.resolve(absRoot, cleanRel);
  if (!resolved.startsWith(absRoot + path.sep)) {
    throw new Error('Path traversal outside workspace is forbidden');
  }
  return resolved;
}

/** Git's own data, of the project or of a repository inside it. */
export const isGitPath = (relPath: string) =>
  relPath.split('/').some((part) => part.toLowerCase() === '.git');
export const GIT_IS_PROTECTED = "Git's own files (.git) can't be changed here";

const isInside = (root: string, candidate: string) =>
  candidate === root || candidate.startsWith(root + path.sep);

/**
 * `resolveSafeWorkspaceFile` plus symlink checks. Agents control the workspace, so a planted link
 * (`README.md -> /data/emberline.db`, `src -> /opt`) must never let the explorer read or write
 * outside it, and neither may one in the place of the whole workspace. The nearest existing ancestor
 * must resolve inside the workspace and, unless `allowLinkTarget` (delete removes the link itself), the
 * file must not be a symlink. Returns the file below the real workspace, `root`.
 */
async function resolveContainedWorkspaceFile(
  workspacePath: string,
  relPath: string,
  { allowLinkTarget = false, write = false }: { allowLinkTarget?: boolean; write?: boolean } = {},
): Promise<{ root: string; file: string }> {
  const realRoot = await realWorkspace(workspacePath);
  const resolved = resolveSafeWorkspaceFile(realRoot, relPath);
  let ancestor = path.dirname(resolved);
  while (!existsSync(ancestor) && ancestor !== path.dirname(ancestor)) ancestor = path.dirname(ancestor);
  const realAncestor = await realpath(ancestor);
  if (!isInside(realRoot, realAncestor)) {
    throw new Error('Path resolves outside the workspace through a symlink');
  }
  // Both the path as given and where links inside the workspace lead it.
  if (write && [path.relative(realRoot, resolved), path.relative(realRoot, realAncestor)].some(isGitPath)) {
    throw new Error(GIT_IS_PROTECTED);
  }
  const entry = await lstat(resolved).catch(() => null);
  if (entry?.isSymbolicLink() && !allowLinkTarget) {
    throw new Error(`Refusing to follow symlink: ${relPath}`);
  }
  return { root: realRoot, file: resolved };
}

/** Opens what is there, without following a link or waiting at a pipe; nothing is emptied yet. */
const WRITE_NO_FOLLOW = fsConstants.O_WRONLY | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK;
const READ_WRITE_NO_FOLLOW = fsConstants.O_RDWR | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK;

export const versionOf = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex');

/** The folder of a contained file, made when missing: its real path, which must still be inside. */
async function containedFolder(root: string, absFile: string): Promise<string> {
  await mkdir(path.dirname(absFile), { recursive: true });
  // mkdir walks the folder chain by path: the folder it ends at must still be inside.
  const realDir = await realpath(path.dirname(absFile));
  if (!isInside(root, realDir)) {
    throw new Error('Path resolves outside the workspace through a symlink');
  }
  return realDir;
}

/**
 * Writes a file a person saved or uploaded, over the one there or as a new one. The opened file must
 * be the one in its folder's real path before a byte of it changes: a folder an agent swaps for a link
 * after the check is refused. Written in place, so the file keeps its owner and mode.
 */
async function writeWorkspaceFile(
  workspacePath: string,
  relPath: string,
  data: Uint8Array,
  { version, onlyNew = false }: { version?: string; onlyNew?: boolean } = {},
): Promise<void> {
  const { root, file: absFile } = await resolveContainedWorkspaceFile(workspacePath, relPath, {
    write: true,
  });
  const gone = () => conflict(`${relPath} was deleted since you opened it.`, FILE_CHANGED_CODES.gone);
  if (version !== undefined && !existsSync(absFile)) throw gone();
  const realDir = await containedFolder(root, absFile);
  const target = path.join(realDir, path.basename(absFile));
  const create = () =>
    createExclusiveFile(realDir, path.basename(absFile)).catch((error: unknown) => {
      throw (error as { code?: string }).code === 'EEXIST' ? conflict(`${relPath} is already there`) : error;
    });
  const handle = onlyNew
    ? await create()
    : await open(target, version === undefined ? WRITE_NO_FOLLOW : READ_WRITE_NO_FOLLOW).catch(
        (error: unknown) => {
          if (!isMissing(error)) throw error;
          if (version !== undefined) throw gone();
          return create();
        },
      );
  try {
    if ((await fdPath(handle)) !== target || !(await handle.stat()).isFile())
      throw new Error('Path resolves outside the workspace through a symlink');
    if (version !== undefined && versionOf(await handle.readFile()) !== version)
      throw conflict(`${relPath} was changed since you opened it.`, FILE_CHANGED_CODES.changed);
    await handle.truncate(0);
    // From the start, wherever reading it left off.
    for (let at = 0; at < data.length;)
      at += (await handle.write(data, at, data.length - at, at)).bytesWritten;
  } finally {
    await handle.close();
  }
}

/**
 * The one file the explorer shows under `.emberline` (scratch files stay hidden): the folder and
 * `worktree.yml` when that is a regular file, nothing otherwise (a link is never listed).
 */
async function worktreeYmlEntries(absRoot: string): Promise<WorkspaceFileEntry[]> {
  const dirRel = path.dirname(ADOPT_FILE_PATHS.worktreeYml);
  try {
    const [dirStat, fileStat] = await Promise.all([
      lstat(path.join(absRoot, dirRel)),
      lstat(path.join(absRoot, ADOPT_FILE_PATHS.worktreeYml)),
    ]);
    if (!dirStat.isDirectory() || !fileStat.isFile()) return [];
    return [
      { path: dirRel, name: dirRel, kind: 'directory', sizeBytes: 0, mtime: dirStat.mtime.toISOString() },
      {
        path: ADOPT_FILE_PATHS.worktreeYml,
        name: path.basename(ADOPT_FILE_PATHS.worktreeYml),
        kind: 'file',
        sizeBytes: fileStat.size,
        mtime: fileStat.mtime.toISOString(),
      },
    ];
  } catch {
    return [];
  }
}

/** The explorer shows no more rows than these. */
const LISTED_MAX = 2500;

export async function listWorkspaceFilesFlat(
  workspacePath: string,
  max = LISTED_MAX,
): Promise<WorkspaceFileEntry[]> {
  if (!existsSync(workspacePath)) return [];
  const entries: WorkspaceFileEntry[] = [];
  const absRoot = await realWorkspace(workspacePath);

  async function walk(dir: string, depth: number): Promise<void> {
    if (depth > 10 || entries.length >= max) return;
    let items;
    try {
      items = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    items.sort((a, b) => {
      if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    // Asked for together: one after the other takes many times as long in a large folder.
    const shown = items.filter((item) => !EXPLORER_IGNORED.has(item.name)).slice(0, max - entries.length);
    const stats = new Map(
      await Promise.all(
        // A broken symlink has none.
        shown.map(async (item) => [item, await stat(path.join(dir, item.name)).catch(() => null)] as const),
      ),
    );
    for (const item of items) {
      if (dir === absRoot && item.name === '.emberline' && item.isDirectory()) {
        entries.push(...(await worktreeYmlEntries(absRoot)));
        continue;
      }
      const st = stats.get(item);
      if (!st) continue;
      const fullPath = path.join(dir, item.name);
      const entry = {
        path: path.relative(absRoot, fullPath),
        name: item.name,
        mtime: st.mtime.toISOString(),
      };
      if (item.isDirectory()) {
        entries.push({ ...entry, kind: 'directory', sizeBytes: 0 });
        await walk(fullPath, depth + 1);
      } else if (item.isFile()) {
        entries.push({ ...entry, kind: 'file', sizeBytes: st.size });
      }
      if (entries.length >= max) return;
    }
  }

  await walk(absRoot, 0);
  return entries;
}

export async function readWorkspaceFileContent(
  workspacePath: string,
  targetId: string,
  relPath: string,
): Promise<WorkspaceFileContentResponse> {
  const { absFile, handle, size } = await openContained(workspacePath, relPath);
  let buf: Buffer;
  try {
    const ext = path.extname(absFile).toLowerCase();
    if (KNOWN_BINARY_EXTENSIONS.has(ext) || size > 2 * 1024 * 1024)
      return { targetId, path: relPath, content: '', binary: true, sizeBytes: size };
    buf = await handle.readFile();
  } finally {
    await handle.close().catch(() => undefined);
  }
  const sample = buf.subarray(0, 8192);
  const binary = sample.includes(0);
  return {
    targetId,
    path: relPath,
    content: binary ? '' : buf.toString('utf-8'),
    binary,
    sizeBytes: size,
    ...(binary ? {} : { version: versionOf(buf) }),
  };
}

const SEARCHED_FILES_MAX = 20_000;
/** A larger text file is hardly written by hand. */
const SEARCHED_BYTES_MAX = 1024 * 1024;
const SEARCH_MS = 8_000;
const SEARCH_AT_ONCE = 8;
const HITS_MAX = 200;
const HITS_PER_FILE = 20;
/** So much of a long line is shown, and so little before what was found that a narrow list shows both. */
const HIT_TEXT_MAX = 200;
const HIT_TEXT_BEFORE = 10;

/** The lines with `words` in one file, whatever the case of its letters. */
export function linesWith(words: string, relPath: string, content: string): WorkspaceTextHit[] {
  const find = new RegExp(words.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&'), 'iu');
  if (!find.test(content)) return [];
  return content.split(/\r\n|\r|\n/).flatMap((line, i) => {
    const found = find.exec(line);
    if (!found) return [];
    const start = line.slice(0, found.index).search(/\S|$/);
    const from = Math.max(start, found.index - HIT_TEXT_BEFORE);
    const cut = from > start ? '…' : '';
    return [
      {
        path: relPath,
        line: i + 1,
        column: found.index + 1,
        text: cut + line.slice(from, from + HIT_TEXT_MAX - cut.length),
        at: found.index - from + cut.length,
        length: found[0].length,
      },
    ];
  });
}

/** Looks for a text in the files as they are now, committed or not, in the order of the explorer. */
export async function searchWorkspaceFiles(
  workspacePath: string,
  words: string,
  /** Nobody waits for it any more. */
  left: () => boolean = () => false,
): Promise<WorkspaceTextSearchResponse> {
  const until = Date.now() + SEARCH_MS;
  const listed = await listWorkspaceFilesFlat(workspacePath, SEARCHED_FILES_MAX);
  const files = listed.filter(
    ({ kind, path: file, sizeBytes }) =>
      kind === 'file' &&
      sizeBytes <= SEARCHED_BYTES_MAX &&
      !KNOWN_BINARY_EXTENSIONS.has(path.extname(file).toLowerCase()),
  );
  const hits: WorkspaceTextHit[] = [];
  let more = listed.length >= SEARCHED_FILES_MAX;
  for (let i = 0; i < files.length; i += SEARCH_AT_ONCE) {
    if (hits.length >= HITS_MAX || Date.now() > until || left()) {
      more = true;
      break;
    }
    const found = await Promise.all(
      files.slice(i, i + SEARCH_AT_ONCE).map(({ path: file }) =>
        readWorkspaceFileContent(workspacePath, '', file).then(
          ({ content }) => linesWith(words, file, content),
          // Deleted or swapped since it was listed.
          () => [],
        ),
      ),
    );
    for (const lines of found) {
      if (lines.length > HITS_PER_FILE) more = true;
      hits.push(...lines.slice(0, HITS_PER_FILE));
    }
  }
  return { hits: hits.slice(0, HITS_MAX), more: more || hits.length > HITS_MAX };
}

/** Opens a file for reading; a folder, a pipe and whatever else is no file are refused. */
async function openContained(
  workspacePath: string,
  relPath: string,
): Promise<OpenedFile & { absFile: string }> {
  const { root, file: absFile } = await resolveContainedWorkspaceFile(workspacePath, relPath);
  if (!existsSync(absFile)) throw new Error(`File not found: ${relPath}`);
  if ((await stat(absFile)).isDirectory()) throw new Error(`Cannot read directory as file: ${relPath}`);
  // A link among its folders that leads to another place in the project was allowed above.
  const real = path.join(await realpath(path.dirname(absFile)), path.basename(absFile));
  if (!isInside(root, real)) throw new Error('Path resolves outside the workspace through a symlink');
  return { ...(await openVerifiedFile(real, real)), absFile };
}

/** The whole file, piece by piece: it can be larger than what core has room for. */
export async function readWorkspaceFileRaw(
  workspacePath: string,
  relPath: string,
): Promise<{
  fileName: string;
  contentType: string;
  sizeBytes: number;
  stream: Readable;
}> {
  const { absFile, ...opened } = await openContained(workspacePath, relPath);
  return {
    fileName: path.basename(absFile),
    contentType: mimeTypeOf(absFile),
    sizeBytes: opened.size,
    stream: streamOpenedFile(opened),
  };
}

/** The name itself when it is free, else `notes-copy.md`, then `notes-copy-2.md`. */
async function freeCopyName(rel: string, taken: (rel: string) => Promise<boolean>): Promise<string> {
  if (!(await taken(rel))) return rel;
  const { dir, name, ext } = path.posix.parse(rel);
  for (let n = 1; ; n++) {
    const next = path.posix.join(dir, `${name}-copy${n > 1 ? `-${n}` : ''}${ext}`);
    if (!(await taken(next))) return next;
  }
}

export async function uploadWorkspaceFiles(
  workspacePath: string,
  targetId: string,
  files: UploadWorkspaceFileItem[],
  onConflict: UploadWorkspaceFilesBody['onConflict'] = 'ask',
): Promise<UploadWorkspaceFilesResponse> {
  const taken = async (rel: string) =>
    (await lstat((await resolveContainedWorkspaceFile(workspacePath, rel)).file).catch((error: unknown) => {
      if (isMissing(error)) return null;
      throw error;
    })) !== null;
  const items = files.map((item) => ({ ...item, rel: item.path.replace(/\\/g, '/').replace(/^\/+/, '') }));
  if (onConflict === 'ask') {
    const conflicts: string[] = [];
    for (const { rel } of items) if (await taken(rel)) conflicts.push(rel);
    if (conflicts.length > 0) return { targetId, uploadedPaths: [], conflicts };
  }
  const uploadedPaths: string[] = [];
  for (const item of items) {
    const cleanRel = onConflict === 'keep_both' ? await freeCopyName(item.rel, taken) : item.rel;
    const rawBase64 = item.dataBase64.includes(',') ? (item.dataBase64.split(',')[1] ?? '') : item.dataBase64;
    const buf = Buffer.from(rawBase64, 'base64');
    await writeWorkspaceFile(workspacePath, cleanRel, buf, { onlyNew: onConflict !== 'replace' });
    uploadedPaths.push(cleanRel);
  }
  return {
    targetId,
    uploadedPaths,
    conflicts: [],
  };
}

export async function writeWorkspaceFileContent(
  workspacePath: string,
  targetId: string,
  relPath: string,
  content: string,
  version?: string,
): Promise<WorkspaceFileContentResponse> {
  const data = Buffer.from(content, 'utf-8');
  await writeWorkspaceFile(workspacePath, relPath, data, { version });
  return {
    targetId,
    path: relPath,
    content,
    binary: false,
    sizeBytes: data.length,
    version: versionOf(data),
  };
}

/**
 * A new file inside the workspace (wizard reference files, answer attachments): contained, no link
 * followed, never overwritten. O_NOFOLLOW guards only the last component, so the file is created in
 * its folder's real path and the descriptor must name it there: a folder the agent swaps for a link
 * after the check is refused before any data is written, and the empty file it made is removed.
 */
export async function writeNewWorkspaceFile(
  workspacePath: string,
  relPath: string,
  data: Uint8Array,
  { executable = false }: { executable?: boolean } = {},
): Promise<void> {
  const { root, file: absFile } = await resolveContainedWorkspaceFile(workspacePath, relPath);
  const realDir = await containedFolder(root, absFile);
  const name = path.basename(absFile);
  const handle = await createExclusiveFile(realDir, name);
  try {
    await handle.writeFile(data);
    if (executable) await handle.chmod(0o755);
  } catch (error) {
    // A half-written file is of no use: it goes again while the entry there is still this very file.
    const target = path.join(realDir, name);
    const [mine, there] = await Promise.all([
      handle.stat().catch(() => null),
      lstat(target).catch(() => null),
    ]);
    if (mine && there && mine.ino === there.ino && mine.dev === there.dev) {
      await unlink(target).catch(() => undefined);
    }
    throw error;
  } finally {
    await handle.close();
  }
}

export async function deleteWorkspaceFileEntry(workspacePath: string, relPath: string): Promise<void> {
  const { file } = await resolveContainedWorkspaceFile(workspacePath, relPath, { allowLinkTarget: true });
  await rm(file, { recursive: true, force: true });
}
