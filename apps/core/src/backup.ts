/**
 * `node dist/backup.js` (used by `make backup`): writes a consistent copy of the live database to
 * <data>/backups/emberline-<UTC timestamp>.db with `VACUUM INTO` (safe while core runs, WAL
 * included), keeps the newest EMBERLINE_BACKUP_KEEP (default 10) and prints the new file's path.
 * Settings → Backups lists it with the ones made there (backups/service.ts).
 */
import { chmodSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { backupsDir, DATABASE_FILE, manualKeep, newBackupFile, pruneBackups } from './backups/files.js';
import { loadConfig } from './config.js';

export function backupDatabase(dataDir: string, keep: number, now = new Date()): string {
  const dir = backupsDir(dataDir);
  mkdirSync(dir, { recursive: true });
  // Not listed until it is whole.
  const partial = path.join(dir, `backup-${process.pid}.partial`);
  rmSync(partial, { force: true });
  const sqlite = new Database(path.join(dataDir, DATABASE_FILE), { readonly: true, fileMustExist: true });
  try {
    sqlite.exec(`VACUUM INTO '${partial.replaceAll("'", "''")}'`);
    chmodSync(partial, 0o600);
  } catch (error) {
    rmSync(partial, { force: true });
    throw error;
  } finally {
    sqlite.close();
  }
  const target = newBackupFile(dir, 'manual', now);
  renameSync(partial, target);
  pruneBackups(dataDir, 'manual', keep);
  return target;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  process.stdout.write(`${backupDatabase(loadConfig().dataDir, manualKeep())}\n`);
}
