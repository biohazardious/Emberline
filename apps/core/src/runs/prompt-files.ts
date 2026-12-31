/** Files sent with a message to a run: stored in its worktree, and named at the end of the message. */
import { existsSync } from 'node:fs';
import { ANSWER_LIMITS, type ProjectMaterial } from '@emberline/protocol';
import { HttpError } from '../errors.js';
import { deleteWorkspaceFileEntry, writeNewWorkspaceFile } from '../factory/files.js';
import { decodeMaterials } from '../factory/materials.js';
import { answerAttachmentPaths, filesBlock } from './answer.js';

/**
 * Stores `attachments` in the worktree and sends `text` with their paths. A message that could not be
 * sent leaves none of its files behind.
 */
export async function sendWithFiles<T>(
  worktreePath: string | null,
  text: string,
  attachments: readonly ProjectMaterial[],
  send: (text: string) => Promise<T>,
): Promise<T> {
  if (attachments.length === 0) return send(text);
  const decoded = decodeMaterials(attachments, ANSWER_LIMITS);
  if (!worktreePath || !existsSync(worktreePath))
    throw new HttpError(
      409,
      'worktree_missing',
      "this run's worktree was removed; start a new run or discard it",
    );
  const paths = answerAttachmentPaths(
    decoded.map((d) => d.name),
    new Date(),
  );
  const written: string[] = [];
  try {
    for (const [i, d] of decoded.entries()) {
      await writeNewWorkspaceFile(worktreePath, paths[i]!, d.bytes);
      written.push(paths[i]!);
    }
    const files = decoded.map((d, i) => ({ path: paths[i]!, mimeType: d.mimeType, sizeBytes: d.sizeBytes }));
    return await send(`${text}\n\n${filesBlock(files)}`.trimStart());
  } catch (error) {
    for (const p of written) await deleteWorkspaceFileEntry(worktreePath, p).catch(() => undefined);
    throw error;
  }
}
