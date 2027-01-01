import { rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { firstZodIssue, type AgentFileRejected } from '@emberline/protocol';
import type { z } from 'zod';
import { readProjectText } from './project-text.js';

export type AgentFileParse<T> = { ok: true; data: T } | { ok: false; issue: string };

/** Parses an agent-written JSON file against its protocol schema; never throws. */
export function parseAgentFile<S extends z.ZodType>(raw: string, schema: S): AgentFileParse<z.output<S>> {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (error) {
    return { ok: false, issue: `invalid JSON: ${error instanceof Error ? error.message : String(error)}` };
  }
  const parsed = schema.safeParse(json);
  return parsed.success ? { ok: true, data: parsed.data } : { ok: false, issue: firstZodIssue(parsed.error) };
}

/** Reads and parses an agent-written file of the project; null when it is not there, never throws. */
export async function readAgentFile<S extends z.ZodType>(
  workspacePath: string,
  relPath: string,
  schema: S,
): Promise<AgentFileParse<z.output<S>> | null> {
  try {
    const raw = await readProjectText(workspacePath, relPath);
    return raw === null ? null : parseAgentFile(raw, schema);
  } catch (error) {
    return { ok: false, issue: `unreadable: ${error instanceof Error ? error.message : String(error)}` };
  }
}

/** `.emberline/new-tickets.json` -> `.emberline/new-tickets.rejected.json`. */
export function rejectedPathOf(relPath: string): string {
  return relPath.replace(/\.json$/, '') + '.rejected.json';
}

/** A rejected agent file: what was written, where it was kept, and why. */
export type AgentFileRejection = Pick<AgentFileRejected, 'file' | 'rejectedAs' | 'issue'>;

/**
 * Moves a rejected agent file aside (replacing an older rejection of the same file), so it is not
 * read again but stays for a person to look at.
 */
export async function keepRejected(
  workspacePath: string,
  relPath: string,
  issue: string,
): Promise<AgentFileRejection> {
  const rejectedAs = rejectedPathOf(relPath);
  const from = path.join(workspacePath, relPath);
  await rename(from, path.join(workspacePath, rejectedAs)).catch(() => rm(from, { force: true }));
  return { file: relPath, rejectedAs, issue: issue.slice(0, 500) };
}
