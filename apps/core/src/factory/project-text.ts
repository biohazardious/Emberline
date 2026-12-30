/**
 * Text files that core itself reads and writes in a project folder (PROJECT.md, `.emberline/*`). Agents
 * control that folder, so no link is ever followed: `PROJECT.md -> /data/secrets.key` must neither show
 * that file nor write over it.
 */
import { randomUUID } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { lstat, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { isMissing, UnsafePathError } from '../outputs/safe-fs.js';
import { readWorktreeBytes } from '../runs/git.js';
import { writeNewWorkspaceFile } from './files.js';

const MAX_TEXT_BYTES = 16 * 1024 * 1024;

/** The bytes of a regular file; null when it is missing. Throws for a link, a folder or a huge file. */
export async function readProjectBytes(root: string, rel: string): Promise<Buffer | null> {
  try {
    const bytes = await readWorktreeBytes(root, rel, MAX_TEXT_BYTES);
    if (bytes === null) throw new Error(`${rel} is too large to read`);
    return bytes;
  } catch (error) {
    if (isMissing(error)) return null;
    throw error;
  }
}

export async function readProjectText(root: string, rel: string): Promise<string | null> {
  return (await readProjectBytes(root, rel))?.toString('utf8') ?? null;
}

/** The project's own package.json for callers that cannot wait; null for none, a link or a pipe. */
export function readPackageJsonSync(root: string): string | null {
  const file = path.join(root, 'package.json');
  try {
    const info = lstatSync(file);
    return info.isFile() && info.size <= MAX_TEXT_BYTES ? readFileSync(file, 'utf8') : null;
  } catch {
    return null;
  }
}

/** Whether something other than a regular file (a link, a folder) has the name. */
export async function isNoRegularFile(root: string, rel: string): Promise<boolean> {
  const info = await lstat(path.join(root, rel)).catch(() => null);
  return info !== null && !info.isFile();
}

/**
 * Writes the whole file, so that a reader sees either the old text or the new one. The new file is
 * made in the verified folder and takes the old one's place; anything there but a regular file is refused.
 */
export async function writeProjectText(root: string, rel: string, text: string): Promise<void> {
  if (await isNoRegularFile(root, rel)) throw new UnsafePathError(`${rel} is not a regular file`);
  const draft = path.join(path.dirname(rel), `.${path.basename(rel)}.${randomUUID()}.tmp`);
  await writeNewWorkspaceFile(root, draft, Buffer.from(text, 'utf8'));
  try {
    await rename(path.join(root, draft), path.join(root, rel));
  } catch (error) {
    await rm(path.join(root, draft), { force: true }).catch(() => undefined);
    throw error;
  }
}
