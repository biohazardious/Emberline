import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { eq } from 'drizzle-orm';
import { type BetterSQLite3Database, drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { ensureSearchIndex } from '../search/index-tables.js';
import { openSetting, sealSetting } from '../secrets/fields.js';
import { tellChanged } from '../changes.js';
import * as schema from './schema.js';

/** The drizzle database; `$client` is the better-sqlite3 connection (raw SQL at start-up, secrets/startup.ts). */
export type Db = BetterSQLite3Database<typeof schema> & { $client: Database.Database };

/** Same relative location from src/db (dev/tests) and dist/db (production). */
const MIGRATIONS_DIR = fileURLToPath(new URL('../../drizzle', import.meta.url));

export interface OpenedDb {
  db: Db;
  close(): void;
}

/**
 * better-sqlite3's `get` of a write that returns its row (`update … returning`) drops an error of the
 * commit: on a full disk it handed out the new row, and nothing was saved. `all` throws it.
 */
export function throwFailedCommits(sqlite: Database.Database): void {
  const prepare = sqlite.prepare.bind(sqlite);
  sqlite.prepare = ((source: string) => {
    const statement = prepare(source);
    if (!statement.readonly && statement.reader)
      statement.get = (...params: unknown[]) => statement.all(...params)[0];
    return statement;
  }) as typeof sqlite.prepare;
}

/** Opens (or creates) the database and applies pending migrations. Pass `:memory:` for tests. */
export function openDb(file: string): OpenedDb {
  if (file !== ':memory:') mkdirSync(path.dirname(file), { recursive: true });
  const sqlite = new Database(file);
  throwFailedCommits(sqlite);
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('foreign_keys = ON');
  sqlite.pragma('busy_timeout = 5000');
  const db = drizzle({ client: sqlite, schema });
  if (file !== ':memory:') backupBeforeMigrations(sqlite, file);
  migrate(db, { migrationsFolder: MIGRATIONS_DIR });
  ensureSearchIndex(sqlite);
  return { db, close: () => sqlite.close() };
}

const KEPT_MIGRATION_BACKUPS = 3;

/** Newest applied migration timestamp, or null for a database that has never been migrated. */
export function lastAppliedMigration(sqlite: Database.Database): number | null {
  const table = sqlite
    .prepare(`select name from sqlite_master where type = 'table' and name = '__drizzle_migrations'`)
    .get();
  if (!table) return null;
  const row = sqlite.prepare('select max(created_at) as last from __drizzle_migrations').get() as {
    last: number | null;
  };
  return row.last;
}

const migrationJournal = () =>
  JSON.parse(readFileSync(path.join(MIGRATIONS_DIR, 'meta', '_journal.json'), 'utf8')) as {
    entries: { when: number; tag: string }[];
  };

/** Timestamp of the newest migration this version has. */
export const newestMigration = (): number => Math.max(...migrationJournal().entries.map((e) => e.when));

/**
 * Snapshots an existing database (`VACUUM INTO`, consistent under WAL) before pending migrations
 * run, so a failed or destructive migration can be rolled back by hand. Keeps the newest few.
 */
function backupBeforeMigrations(sqlite: Database.Database, file: string): void {
  const last = lastAppliedMigration(sqlite);
  if (last === null) return; // fresh database: nothing to protect
  const pending = migrationJournal().entries.filter((entry) => entry.when > last);
  if (pending.length === 0) return;

  const dir = path.dirname(file);
  const prefix = `${path.basename(file)}.pre-migration-`;
  const target = path.join(dir, `${prefix}${Date.now()}.bak`);
  if (existsSync(target)) return;
  sqlite.exec(`VACUUM INTO '${target.replaceAll("'", "''")}'`);
  const backups = readdirSync(dir)
    .filter((name) => name.startsWith(prefix) && name.endsWith('.bak'))
    .sort();
  for (const old of backups.slice(0, Math.max(0, backups.length - KEPT_MIGRATION_BACKUPS))) {
    rmSync(path.join(dir, old), { force: true });
  }
}

/** A settings value; secret fields (secrets/fields.ts) are opened in memory. */
export function getSetting<T>(db: Db, key: string): T | undefined {
  const row = db.select().from(schema.settings).where(eq(schema.settings.key, key)).get();
  return (row ? openSetting(key, row.value) : undefined) as T | undefined;
}

/** Stores a settings value; secret fields (secrets/fields.ts) are sealed first. */
export function setSetting(db: Db, key: string, plain: unknown): void {
  const value = sealSetting(key, plain);
  db.insert(schema.settings)
    .values({ key, value })
    .onConflictDoUpdate({ target: schema.settings.key, set: { value } })
    .run();
  if (SHOWN_SETTINGS.has(key)) tellChanged('settings');
}

export function deleteSetting(db: Db, key: string): void {
  db.delete(schema.settings).where(eq(schema.settings.key, key)).run();
}

/** What `/api/factory/settings` is made of; the sign-ins are noted when they change. */
const SHOWN_SETTINGS: ReadonlySet<string> = new Set([
  'factory.settings',
  'factory.personas',
  'factory.providerKeys',
  'agents.signIns',
]);
