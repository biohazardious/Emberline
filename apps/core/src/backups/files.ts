/**
 * The backup files: `<data>/backups/emberline-<UTC timestamp>[.auto|.before-restore|.uploaded].db`, and the
 * snapshots that core takes next to the database before migrations (db/index.ts).
 */
import { copyFileSync, existsSync, linkSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import type { Backup, BackupKind } from '@emberline/protocol';

export const DATABASE_FILE = 'emberline.db';
export const LAST_RESTORE_KEY = 'backups.lastRestore';
export const DEFAULT_MANUAL_KEEP = 10;

type StoredKind = Exclude<BackupKind, 'before_update'>;
const SUFFIX: Record<StoredKind, string> = {
  manual: '',
  scheduled: '.auto',
  before_restore: '.before-restore',
  uploaded: '.uploaded',
};
const STORED = /^emberline-(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z(\.auto|\.before-restore|\.uploaded)?\.db$/;
const SNAPSHOT = /^emberline\.db\.pre-migration-(\d{10,16})\.bak$/;

export const backupsDir = (dataDir: string) => path.join(dataDir, 'backups');

/** `EMBERLINE_BACKUP_KEEP`: how many backups made by hand are kept. */
export function manualKeep(env: NodeJS.ProcessEnv = process.env): number {
  const keep = Math.floor(Number(env.EMBERLINE_BACKUP_KEEP?.trim() || DEFAULT_MANUAL_KEEP));
  return Number.isFinite(keep) ? Math.max(1, keep) : DEFAULT_MANUAL_KEEP;
}

/** A path for a new backup that no file has yet: two within one second get different times. */
export function newBackupFile(dir: string, kind: StoredKind, now: Date): string {
  for (let at = now.getTime(); ; at += 1000) {
    const stamp = new Date(at)
      .toISOString()
      .replace(/[-:]/g, '')
      .replace(/\.\d+Z$/, 'Z');
    const file = path.join(dir, `emberline-${stamp}${SUFFIX[kind]}.db`);
    if (!existsSync(file)) return file;
  }
}

/** When the backup was made, by a file name that Emberline gave it. */
export const madeAt = (name: string): Date | null => {
  const known = describe(name);
  return known && new Date(known.createdAt);
};

function describe(name: string): Pick<Backup, 'kind' | 'createdAt'> | null {
  const stored = STORED.exec(name);
  if (stored) {
    const [, y, mo, d, h, mi, s, suffix = ''] = stored;
    const at = new Date(`${y}-${mo}-${d}T${h}:${mi}:${s}Z`);
    if (Number.isNaN(at.getTime())) return null;
    const kind = (Object.keys(SUFFIX) as StoredKind[]).find((k) => SUFFIX[k] === suffix)!;
    return { kind, createdAt: at.toISOString() };
  }
  const snapshot = SNAPSHOT.exec(name);
  if (!snapshot) return null;
  const at = new Date(Number(snapshot[1]));
  return Number.isNaN(at.getTime()) ? null : { kind: 'before_update', createdAt: at.toISOString() };
}

export type BackupFile = Backup & { file: string };

/** Every backup, newest first. */
export function listBackups(dataDir: string): BackupFile[] {
  const found: BackupFile[] = [];
  for (const dir of [backupsDir(dataDir), dataDir]) {
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir)) {
      const what = describe(name);
      if (!what || (what.kind === 'before_update') !== (dir === dataDir)) continue;
      const file = path.join(dir, name);
      const stat = statSync(file, { throwIfNoEntry: false });
      if (stat?.isFile()) found.push({ name, ...what, sizeBytes: stat.size, file });
    }
  }
  return found.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.name.localeCompare(a.name));
}

/**
 * The files of the assistant's chats as they were with this backup. Only the one a restore makes of the
 * state before it has them: going back to it brings the files of its newer messages back too.
 */
export const chatFilesOf = (backup: string) => `${backup.replace(/\.(db|bak)$/, '')}.files`;

/** Copies a folder of files that are never changed in place, so a second name for each is enough. */
export function linkFolder(from: string, to: string): void {
  mkdirSync(to, { recursive: true, mode: 0o700 });
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    const [source, target] = [path.join(from, entry.name), path.join(to, entry.name)];
    if (entry.isDirectory()) linkFolder(source, target);
    else if (entry.isFile())
      try {
        linkSync(source, target);
      } catch {
        // A file system without links.
        copyFileSync(source, target);
      }
  }
}

export function deleteBackup(file: string): void {
  rmSync(file, { force: true });
  rmSync(chatFilesOf(file), { recursive: true, force: true });
}

/** Deletes all but the newest `keep` backups of one kind; the others are not counted. `spare` stays anyway. */
export function pruneBackups(dataDir: string, kind: StoredKind, keep: number, spare?: string): void {
  const old = listBackups(dataDir)
    .filter((b) => b.kind === kind)
    .slice(keep);
  for (const { file } of old) if (file !== spare) deleteBackup(file);
}
