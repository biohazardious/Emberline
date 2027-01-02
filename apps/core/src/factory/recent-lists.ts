import type { WorkspaceFileEntry } from '@emberline/protocol';
import { listWorkspaceFilesFlat, versionOf } from './files.js';

/** A list this old is not given again, however long it took to make. */
const MAX_AGE_MS = 15_000;
const MIN_AGE_MS = 1_500;
/** Listing the files of a folder takes at most one part in this many of the time. */
const SHARE = 20;
/** Folders remembered; each page that lists files looks at one. */
const FOLDERS_MAX = 20;

export interface FileList {
  entries: WorkspaceFileEntry[];
  /** Of the entries alone. */
  version: string;
}

interface Kept {
  list: Promise<FileList>;
  /** Unset while the folder is being read. */
  until?: number;
}

/**
 * The files of a workspace for the pages that ask again and again: those that ask at the same time
 * share one look at the folder, and a large folder is looked at less often than a small one.
 */
export class RecentLists {
  private readonly kept = new Map<string, Kept>();

  constructor(
    private readonly list = listWorkspaceFilesFlat,
    private readonly now: () => number = Date.now,
  ) {}

  /** `recent`: one that is a moment old will do. */
  async of(workspacePath: string, recent: boolean): Promise<FileList> {
    const known = this.kept.get(workspacePath);
    if (known && recent && (known.until === undefined || this.now() < known.until)) return known.list;
    const from = this.now();
    const kept: Kept = { list: this.read(workspacePath) };
    this.kept.delete(workspacePath);
    this.kept.set(workspacePath, kept);
    if (this.kept.size > FOLDERS_MAX) this.kept.delete(this.kept.keys().next().value!);
    try {
      const list = await kept.list;
      const now = this.now();
      kept.until = now + Math.min(MAX_AGE_MS, Math.max(MIN_AGE_MS, (now - from) * SHARE));
      return list;
    } catch (error) {
      if (this.kept.get(workspacePath) === kept) this.kept.delete(workspacePath);
      throw error;
    }
  }

  private async read(workspacePath: string): Promise<FileList> {
    const entries = await this.list(workspacePath);
    return { entries, version: versionOf(Buffer.from(JSON.stringify(entries))) };
  }

  /** Files were changed here: whoever asks next sees it. */
  clear(): void {
    this.kept.clear();
  }
}
