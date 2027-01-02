/**
 * Restoring a backup. Everything that can fail happens on a copy: it is checked, migrated to this
 * version and settled in a folder of its own, then put beside the live database under
 * {@link PENDING_FILE}. The next start swaps it in before the database is opened, so a refused or
 * interrupted restore leaves the live database as it was.
 */
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, renameSync, rmSync } from 'node:fs';
import { copyFile } from 'node:fs/promises';
import path from 'node:path';
import Database from 'better-sqlite3';
import { eq, inArray, isNotNull, lte, notInArray } from 'drizzle-orm';
import { SECOND_STEP_KEY } from '../auth/second-step.js';
import { AWAY_KEY } from '../away/service.js';
import { computeNextCronDate } from '../cron/schedule.js';
import { type Db, newestMigration, lastAppliedMigration, openDb, setSetting } from '../db/index.js';
import { readRepositorySettings, writeRepositorySettings } from '../db/project-settings.js';
import {
  analyses,
  assistantRequests,
  deployments,
  deployServers,
  projects,
  runs,
  scheduledJobs,
  sessions,
  tickets,
} from '../db/schema.js';
import { conflict } from '../errors.js';
import { ASK_AT_HOME_KEY } from '../auth/first-password.js';
import { PREVIEW_PASSWORD_KEY } from '../previews/password.js';
import { PENDING_PIPELINES_KEY } from '../runs/attention.js';
import { applyRunEvent } from '../runs/lifecycle.js';
import { writeFinishing } from '../scheduler/finishing.js';
import { SecretsKeyError } from '../secrets/box.js';
import { assertSecretsReadable, encryptStoredSecrets } from '../secrets/startup.js';
import { UNSEPARATED_KEY } from '../unseparated.js';
import { ACTIVE_CHAINS_KEY, AUTO_START_KEY, SIGN_IN_PAUSES_KEY } from '../tickets/service.js';
import { START_LISTS_KEY } from '../tickets/start-list.js';
import { ASSISTANT_FILES_DIR } from '../assistant/files.js';
import { SECOND_PLACE_KEY, secondPlaceServer } from './second-place.js';
import { chatFilesOf, DATABASE_FILE, LAST_RESTORE_KEY, linkFolder } from './files.js';

export const PENDING_FILE = `${DATABASE_FILE}.restore`;
const PENDING_CHAT_FILES = `${ASSISTANT_FILES_DIR}.restore`;
const STAGING_DIR = 'restore-staging';

/**
 * Kept from the live database: a restore neither brings an old password back, nor drops the second
 * sign-in step, the question for the password at home or the password of the previews, nor changes the schedule, and Home does not take the
 * time since the backup for an absence.
 */
const KEPT_SETTINGS = [
  'auth.passwordHash',
  SECOND_STEP_KEY,
  ASK_AT_HOME_KEY,
  UNSEPARATED_KEY,
  PREVIEW_PASSWORD_KEY,
  'backups.schedule',
  'backups.state',
  SECOND_PLACE_KEY,
  AWAY_KEY,
];

export const DAMAGED_BACKUP =
  'This backup is damaged or is not an Emberline database, so nothing was changed.';
export const NEWER_BACKUP =
  'This backup comes from a newer Emberline. Update Emberline first, then restore it.';
export const OTHER_KEY_BACKUP =
  'The secrets in this backup were encrypted with another secrets key, so nothing was changed. Restoring it needs the key it was made with.';

/** Refuses a file that is no intact Emberline database, or one of a version this core does not know. */
export function assertRestorable(file: string): void {
  let last: number | null;
  try {
    const sqlite = new Database(file, { fileMustExist: true });
    try {
      if (sqlite.pragma('quick_check(1)', { simple: true }) !== 'ok') throw new Error('damaged');
      sqlite.prepare('select 1 from projects limit 1').get();
      last = lastAppliedMigration(sqlite);
    } finally {
      sqlite.close();
    }
    if (last === null) throw new Error('never migrated');
  } catch {
    throw conflict(DAMAGED_BACKUP, 'backup_damaged');
  }
  if (last > newestMigration()) throw conflict(NEWER_BACKUP, 'backup_newer');
}

/**
 * What was under way when the backup was made is over: its agents are gone, and the work may have
 * been merged since. Without this the start after the restore would run old tasks again, merge what
 * waited for its checks, go on with old requests to the assistant and with old deploys, and catch up
 * on every scheduled job at once.
 */
export function settleRestored(db: Db, now: Date, defaultTimeZone: string): void {
  const open = db
    .select({ id: runs.id, endedAt: runs.endedAt })
    .from(runs)
    .where(notInArray(runs.state, ['done', 'failed']))
    .all();
  for (const run of open) {
    applyRunEvent(db, run.id, {
      source: 'system',
      type: 'cancelled',
      state: 'failed',
      payload: { reason: 'backup_restored' },
      patch: { endedAt: run.endedAt ?? now, cancelledAt: now, ptydSessionId: null, autoRetryAt: null },
    });
  }
  // A message that waited for its agent is not sent to one that is gone.
  db.update(runs).set({ nextMessage: null }).where(isNotNull(runs.nextMessage)).run();
  db.update(assistantRequests).set({ state: 'stopped' }).where(eq(assistantRequests.state, 'open')).run();
  db.update(deployments)
    .set({
      state: 'failed',
      phase: null,
      left: 'unknown',
      error: 'A backup made during this deploy was restored.',
      finishedAt: now,
    })
    .where(inArray(deployments.state, ['sending', 'running']))
    .run();
  db.update(analyses)
    .set({ state: 'stopped', finishedAt: now })
    .where(eq(analyses.state, 'running'))
    .run();
  // Its time passed while nobody expected it any more.
  db.update(tickets).set({ startAt: null }).where(lte(tickets.startAt, now)).run();
  setSetting(db, ACTIVE_CHAINS_KEY, []);
  setSetting(db, AUTO_START_KEY, []);
  setSetting(db, START_LISTS_KEY, {});
  setSetting(db, SIGN_IN_PAUSES_KEY, {});
  setSetting(db, PENDING_PIPELINES_KEY, {});
  writeFinishing(db, null);
  for (const { id } of db.select({ id: projects.id }).from(projects).all()) {
    if (readRepositorySettings(db, id).pendingMainPush) {
      writeRepositorySettings(db, id, { pendingMainPush: null });
    }
  }
  for (const job of db.select().from(scheduledJobs).where(eq(scheduledJobs.enabled, true)).all()) {
    if (job.nextRunAt > now) continue;
    let next: { nextRunAt: Date } | { enabled: false };
    try {
      next = { nextRunAt: computeNextCronDate(job.cronExpr, now, job.timeZone ?? defaultTimeZone) };
    } catch {
      next = { enabled: false };
    }
    db.update(scheduledJobs).set(next).where(eq(scheduledJobs.id, job.id)).run();
  }
}

/**
 * The password, the sign-ins and the backup schedule stay those of the live database. A job's web
 * address stays on only with the secret it has now: one renewed or switched off since the backup
 * must not work again.
 */
function keepFromLive(db: Db, live: Db): void {
  const read = live.$client.prepare('select value from settings where key = ?');
  const remove = db.$client.prepare('delete from settings where key = ?');
  const insert = db.$client.prepare('insert into settings (key, value) values (?, ?)');
  const signedIn = live.select().from(sessions).all();
  const placeServer = secondPlaceServer(live);
  const server = placeServer
    ? live.select().from(deployServers).where(eq(deployServers.id, placeServer)).get()
    : undefined;
  db.$client.transaction(() => {
    // The second place is kept, so the server it names is too, with the key it has now.
    if (server)
      db.insert(deployServers)
        .values(server)
        .onConflictDoUpdate({ target: deployServers.id, set: server })
        .run();
    for (const key of KEPT_SETTINGS) {
      remove.run(key);
      const row = read.get(key) as { value: string } | undefined;
      if (row) insert.run(key, row.value);
    }
    const hooks = new Map(
      live
        .select()
        .from(scheduledJobs)
        .all()
        .map((job) => [job.id, job.hookSecretHash]),
    );
    for (const job of db.select().from(scheduledJobs).where(isNotNull(scheduledJobs.hookSecretHash)).all()) {
      if (hooks.get(job.id) === job.hookSecretHash) continue;
      db.update(scheduledJobs).set({ hookSecretHash: null }).where(eq(scheduledJobs.id, job.id)).run();
    }
    db.delete(sessions).run();
    for (const row of signedIn) db.insert(sessions).values(row).run();
  })();
}

function fsyncFile(file: string): void {
  const fd = openSync(file, 'r+');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

export interface RestoreOptions {
  dataDir: string;
  /** The backup to restore; only read. */
  source: { file: string; createdAt: string };
  live: Db;
  key: Buffer;
  now: Date;
  timeZone: string;
  /** Called after the copy, before the live database is read: throws when a restore may not go on. */
  assertIdle: () => void;
}

/** Leaves the checked, migrated and settled copy for the next start ({@link applyPendingRestore}). */
export async function prepareRestore(o: RestoreOptions): Promise<void> {
  const staging = path.join(o.dataDir, STAGING_DIR);
  rmSync(staging, { recursive: true, force: true });
  mkdirSync(staging, { recursive: true, mode: 0o700 });
  try {
    const file = path.join(staging, DATABASE_FILE);
    await copyFile(o.source.file, file);
    o.assertIdle();
    assertRestorable(file);
    const { db, close } = openDb(file);
    try {
      try {
        assertSecretsReadable(db.$client, o.key);
      } catch (error) {
        if (error instanceof SecretsKeyError) throw conflict(OTHER_KEY_BACKUP, 'backup_other_key');
        throw error;
      }
      encryptStoredSecrets(db.$client, o.key);
      settleRestored(db, o.now, o.timeZone);
      keepFromLive(db, o.live);
      setSetting(db, LAST_RESTORE_KEY, {
        at: o.now.toISOString(),
        backupCreatedAt: o.source.createdAt,
      });
      // One file without a WAL beside it, so that a single rename moves all of it.
      db.$client.pragma('journal_mode = DELETE');
    } finally {
      close();
    }
    fsyncFile(file);
    const chatFiles = path.join(o.dataDir, PENDING_CHAT_FILES);
    rmSync(chatFiles, { recursive: true, force: true });
    if (existsSync(chatFilesOf(o.source.file))) {
      const staged = path.join(staging, PENDING_CHAT_FILES);
      linkFolder(chatFilesOf(o.source.file), staged);
      renameSync(staged, chatFiles);
    }
    renameSync(file, path.join(o.dataDir, PENDING_FILE));
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

/**
 * At start, before the database is opened: puts a prepared restore in its place. The old database's
 * WAL goes first, since SQLite would otherwise apply it to the restored file.
 */
export function applyPendingRestore(dataDir: string): boolean {
  const pending = path.join(dataDir, PENDING_FILE);
  if (!existsSync(pending)) return false;
  const file = path.join(dataDir, DATABASE_FILE);
  for (const suffix of ['-wal', '-shm', '-journal']) rmSync(`${file}${suffix}`, { force: true });
  // Before the database: a start that ends in between does all of this again.
  const chatFiles = path.join(dataDir, PENDING_CHAT_FILES);
  if (existsSync(chatFiles)) {
    rmSync(path.join(dataDir, ASSISTANT_FILES_DIR), { recursive: true, force: true });
    renameSync(chatFiles, path.join(dataDir, ASSISTANT_FILES_DIR));
  }
  renameSync(pending, file);
  return true;
}
