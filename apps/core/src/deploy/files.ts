/**
 * The files of one commit as a tar archive, read from Git's objects: what is not committed cannot be
 * sent, whatever stands in the project's folder. Every file is checked against the id the commit names.
 */
import { createHash } from 'node:crypto';
import { execFileChecked, RUNNER_BIN, systemCommand } from '../command-exec.js';
import { conflict } from '../errors.js';
import { assertSafeGitConfig, execGitFile, HARDENED_GIT_ARGS, hardenedGitEnv } from '../git-exec.js';

/** Read together with one command; an answer of the runner is limited. */
const BATCH_BYTES = 4 * 1024 * 1024;
const BATCH_FILES = 500;
const MAX_BYTES = 1024 * 1024 * 1024;
const MAX_FILES = 100_000;
const READ_TIMEOUT_MS = 60_000;

const SUBMODULE = 0o160000;
const SYMLINK = 0o120000;
const EXECUTABLE = 0o100755;
const LFS_POINTER = 'version https://git-lfs.github.com/spec/';
/** Emberline's own folder on the server; also in script.ts. */
const OWN_FOLDER = '.emberline-deploy';

interface Entry {
  path: string;
  mode: number;
  oid: string;
  size: number;
}

export interface CommitFiles {
  paths: string[];
  /** Submodules: the commit only names them. */
  submodules: string[];
  /** The archive, piece by piece. `lfs` gets the files of which the commit holds only a pointer. */
  tar: (lfs: string[]) => AsyncGenerator<Buffer>;
}

async function entriesOf(repo: string, commit: string): Promise<Entry[]> {
  const { stdout } = await execGitFile(['-C', repo, 'ls-tree', '-r', '-l', '-z', '--full-tree', commit]);
  return stdout
    .split('\0')
    .filter(Boolean)
    .map((line) => {
      const tab = line.indexOf('\t');
      const [mode, , oid, size] = line.slice(0, tab).split(/ +/);
      return { path: line.slice(tab + 1), mode: parseInt(mode!, 8), oid: oid!, size: Number(size) || 0 };
    });
}

function verified(entry: Entry, bytes: Buffer): Buffer {
  const id = createHash(entry.oid.length === 64 ? 'sha256' : 'sha1')
    .update(`blob ${bytes.length}\0`)
    .update(bytes)
    .digest('hex');
  if (id !== entry.oid) throw conflict('A file of the commit could not be read. Try again.', 'deploy_unread');
  return bytes;
}

/** A file that is longer than one answer of the runner may be, in pieces. */
async function readLong(repo: string, { oid, size }: Entry): Promise<Buffer> {
  await assertSafeGitConfig(repo);
  const pieces: Buffer[] = [];
  for (let from = 0; from < size; from += BATCH_BYTES) {
    const { stdout } = await execFileChecked(
      systemCommand({
        file: RUNNER_BIN.sh,
        args: [
          '-c',
          'from=$1; bytes=$2; shift 2; "$@" | tail -c "+$from" | head -c "$bytes"',
          'sh',
          String(from + 1),
          String(BATCH_BYTES),
          RUNNER_BIN.git,
          ...HARDENED_GIT_ARGS,
          '-C',
          repo,
          'cat-file',
          'blob',
          oid,
        ],
        cwd: '/',
        env: hardenedGitEnv(),
        timeoutMs: READ_TIMEOUT_MS,
        encoding: 'base64',
      }),
    );
    pieces.push(Buffer.from(stdout, 'base64'));
  }
  return Buffer.concat(pieces);
}

async function* contents(repo: string, entries: readonly Entry[]): AsyncGenerator<[Entry, Buffer]> {
  let at = 0;
  while (at < entries.length) {
    const first = entries[at]!;
    if (first.size > BATCH_BYTES) {
      yield [first, verified(first, await readLong(repo, first))];
      at += 1;
      continue;
    }
    const batch: Entry[] = [];
    let bytes = 0;
    while (at < entries.length && batch.length < BATCH_FILES && bytes + entries[at]!.size <= BATCH_BYTES) {
      bytes += entries[at]!.size;
      batch.push(entries[at]!);
      at += 1;
    }
    // Git writes the named objects one after the other, as they are.
    const { stdout } = await execGitFile(['-C', repo, 'show', '--no-textconv', ...batch.map((x) => x.oid)], {
      encoding: 'buffer',
      timeout: READ_TIMEOUT_MS,
    });
    let from = 0;
    for (const entry of batch) {
      yield [entry, verified(entry, stdout.subarray(from, from + entry.size))];
      from += entry.size;
    }
  }
}

const BLOCK = 512;
const padded = (bytes: Buffer): Buffer =>
  Buffer.concat([bytes, Buffer.alloc((BLOCK - (bytes.length % BLOCK)) % BLOCK)]);

/** A ustar header; a longer name or link target comes before it in GNU's way, which every tar reads. */
function header(entry: {
  name: Buffer;
  link?: Buffer;
  mode: number;
  size: number;
  mtime: number;
  type: string;
}): Buffer {
  const block = Buffer.alloc(BLOCK);
  const octal = (value: number, at: number, length: number) =>
    block.write(`${value.toString(8).padStart(length - 1, '0')}\0`, at, 'latin1');
  entry.name.copy(block, 0, 0, 100);
  octal(entry.mode, 100, 8);
  octal(0, 108, 8);
  octal(0, 116, 8);
  octal(entry.size, 124, 12);
  octal(entry.mtime, 136, 12);
  block.fill(' ', 148, 156);
  block.write(entry.type, 156, 'latin1');
  entry.link?.copy(block, 157, 0, 100);
  block.write('ustar  \0', 257, 'latin1');
  const sum = block.reduce((total, byte) => total + byte, 0);
  block.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 'latin1');
  return block;
}

const long = (type: 'L' | 'K', text: Buffer): Buffer[] => {
  if (text.length <= 100) return [];
  const bytes = Buffer.concat([text, Buffer.alloc(1)]);
  return [
    header({ name: Buffer.from('././@LongLink'), mode: 0o644, size: bytes.length, mtime: 0, type }),
    padded(bytes),
  ];
};

/** One file or link of the archive. */
export function tarEntry(path: string, mode: number, content: Buffer, mtime: number): Buffer {
  const name = Buffer.from(`./${path}`);
  if (mode === SYMLINK)
    return Buffer.concat([
      ...long('K', content),
      ...long('L', name),
      header({ name, link: content, mode: 0o777, size: 0, mtime, type: '2' }),
    ]);
  return Buffer.concat([
    ...long('L', name),
    header({ name, mode: mode === EXECUTABLE ? 0o755 : 0o644, size: content.length, mtime, type: '0' }),
    padded(content),
  ]);
}

const isPointer = (content: Buffer): boolean =>
  content.subarray(0, LFS_POINTER.length).toString() === LFS_POINTER;
/** A pointer is a few lines; whatever is longer is a file. */
const POINTER_BYTES = 1024;

/** What a deploy of the commit would leave out, known before anything is sent. */
export async function missingOfCommit(repo: string, commit: string): Promise<string[]> {
  const all = await entriesOf(repo, commit);
  const files = all.filter((entry) => entry.mode !== SUBMODULE && entry.mode !== SYMLINK);
  const missing = all.filter((entry) => entry.mode === SUBMODULE).map((entry) => entry.path);
  // Only a project that uses Git LFS has its small files read.
  let lfs = false;
  const attributes = files.filter((entry) => /(?:^|\/)\.gitattributes$/.test(entry.path));
  for await (const [, content] of contents(repo, attributes)) lfs ||= content.includes('filter=lfs');
  if (!lfs) return missing;
  const small = files.filter((entry) => entry.size >= LFS_POINTER.length && entry.size <= POINTER_BYTES);
  for await (const [entry, content] of contents(repo, small))
    if (isPointer(content)) missing.push(entry.path);
  return missing;
}

export async function filesOfCommit(repo: string, commit: string, now = Date.now()): Promise<CommitFiles> {
  const all = await entriesOf(repo, commit);
  const entries = all.filter((entry) => entry.mode !== SUBMODULE);
  if (entries.length === 0) throw conflict('The commit has no files to deploy.', 'deploy_empty');
  if (
    entries.length > MAX_FILES ||
    entries.reduce((sum, entry) => sum + entry.size, 0) > MAX_BYTES ||
    entries.some((entry) => entry.size > MAX_BYTES / 4)
  )
    throw conflict(
      'The project is too large to send: at most 100,000 files, 1 GB together and 256 MB each.',
      'deploy_too_large',
    );
  // The lists on the server have one name on each line, and its tar reads a backslash in them.
  const odd = entries.find((entry) => /[\p{Cc}\\\uFFFD]/u.test(entry.path));
  if (odd)
    throw conflict(`The name of this file cannot be sent: ${JSON.stringify(odd.path)}`, 'deploy_file_name');
  const own = entries.find((entry) => entry.path === OWN_FOLDER || entry.path.startsWith(`${OWN_FOLDER}/`));
  if (own)
    throw conflict(
      'The project has a folder .emberline-deploy, which Emberline uses on the server.',
      'deploy_own_folder',
    );
  return {
    paths: entries.map((entry) => entry.path),
    submodules: all.filter((entry) => entry.mode === SUBMODULE).map((entry) => entry.path),
    async *tar(lfs) {
      const mtime = Math.floor(now / 1000);
      for await (const [entry, content] of contents(repo, entries)) {
        if (isPointer(content)) lfs.push(entry.path);
        yield tarEntry(entry.path, entry.mode, content, mtime);
      }
      yield Buffer.alloc(BLOCK * 2);
    },
  };
}
