/** Settings → Backups: makes, schedules, lists, deletes and restores backups of core's database. */
import { randomBytes } from 'node:crypto';
import { chmodSync, createWriteStream, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import { type Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  type Backup,
  BackupSchedule,
  type BackupsResponse,
  type RestoreBackupResponse,
  SetBackupPlaceBody,
  UpdateBackupScheduleBody,
} from '@emberline/protocol';
import Database from 'better-sqlite3';
import { and, eq, inArray, isNotNull, isNull, notInArray, or } from 'drizzle-orm';
import { ASSISTANT_FILES_DIR } from '../assistant/files.js';
import { PASSWORD_KEY } from '../auth/plugin.js';
import { computeNextCronDate } from '../cron/schedule.js';
import { type Db, getSetting, setSetting } from '../db/index.js';
import { deployments, projects, runs } from '../db/schema.js';
import { freeBytes, isDiskFull, MIN_FREE_BYTES } from '../disk.js';
import { badRequest, conflict, HttpError, notFound } from '../errors.js';
import type { PtydBridge } from '../ptyd-bridge.js';
import { PENDING_PIPELINES_KEY } from '../runs/attention.js';
import { installedSecretsKey } from '../secrets/box.js';
import {
  type BackupFile,
  backupsDir,
  chatFilesOf,
  DEFAULT_MANUAL_KEEP,
  deleteBackup,
  linkFolder,
  listBackups,
  madeAt,
  LAST_RESTORE_KEY,
  newBackupFile,
  pruneBackups,
} from './files.js';
import { assertRestorable, prepareRestore } from './restore.js';
import { CodeBack } from './code-back.js';
import { SecondPlace } from './second-place.js';

const SCHEDULE_KEY = 'backups.schedule';
/** How the last scheduled backup went; notifications read whether it still fails. */
export const BACKUP_STATE_KEY = 'backups.state';
const DEFAULT_SCHEDULE: BackupSchedule = { every: 'off', weekday: 0, time: '03:00', keep: 7 };
/** Backups a restore takes of the state before it. */
const KEPT_BEFORE_RESTORE = 3;
const TICK_MS = 60_000;
/** What an upload is called until it is checked. */
const UPLOAD = 'upload.partial-';
const NO_ROOM = 'The server has too little free space for this backup.';
const DOWNLOAD_LINK_MS = 5 * 60_000;

export interface ScheduleState {
  /** The next backup is the first one due after this: the last attempt, or when the schedule was set. */
  since: string;
  lastError: BackupsResponse['lastError'];
}

export interface BackupServiceOptions {
  dataDir: string;
  workspacesDir: string;
  timeZone: string;
  manualKeep?: number;
  /** Stops core, so that its container starts it again on the restored database. */
  restart: () => void;
  /** A scheduled backup failed, or only its `copy` in the second place; `message` says why. */
  failed?: (message: string, copy?: boolean) => void;
  log?: (message: string, err?: unknown) => void;
}

const publicBackup = ({ file: _file, ...backup }: BackupFile): Backup => backup;

export class BackupService {
  private timer?: NodeJS.Timeout;
  private busy = false;
  private restoring = false;
  private readonly links = new Map<string, { name: string; until: number }>();
  private readonly manualKeep: number;
  private readonly second: SecondPlace;
  /** Projects' code from the second place. */
  readonly code: CodeBack;

  constructor(
    private readonly db: Db,
    private readonly ptyd: PtydBridge,
    private readonly options: BackupServiceOptions,
  ) {
    this.manualKeep = options.manualKeep ?? DEFAULT_MANUAL_KEEP;
    this.second = new SecondPlace(db, options.dataDir, options.workspacesDir);
    this.code = new CodeBack(db, this.second, options.workspacesDir);
  }

  start(now = new Date()): void {
    this.scheduleNewInstall(now);
    this.dropCutOffUploads();
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref();
  }

  stop(): void {
    clearInterval(this.timer);
    this.second.stop();
  }

  private dropCutOffUploads(): void {
    const dir = backupsDir(this.options.dataDir);
    if (!existsSync(dir)) return;
    for (const name of readdirSync(dir)) if (name.startsWith(UPLOAD)) rmSync(path.join(dir, name), { force: true });
  }

  /** A new Emberline makes a backup every night. One from before keeps what it does, also when that is none. */
  private scheduleNewInstall(now: Date): void {
    if (getSetting(this.db, SCHEDULE_KEY) !== undefined) return;
    if (getSetting(this.db, PASSWORD_KEY) !== undefined) return;
    if (this.db.select({ id: projects.id }).from(projects).limit(1).get()) return;
    setSetting(this.db, SCHEDULE_KEY, { ...DEFAULT_SCHEDULE, every: 'day' } satisfies BackupSchedule);
    this.saveState({ since: now.toISOString(), lastError: null });
  }

  async setSecondPlace(rawBody: unknown): Promise<BackupsResponse> {
    const parsed = SetBackupPlaceBody.safeParse(rawBody);
    if (!parsed.success) throw badRequest(parsed.error.issues.map((i) => i.message).join('; '));
    await this.second.set(parsed.data.place, parsed.data.code);
    void this.copyToSecond();
    return this.get();
  }

  /** Goes on by itself: a slow network must not hold up the page. Answers with why it failed, or null. */
  private copyToSecond(): Promise<string | null> {
    return this.second.copy(
      () => listBackups(this.options.dataDir),
      () => ({ manual: this.manualKeep, scheduled: this.schedule().keep }),
    );
  }

  get(): BackupsResponse {
    const schedule = this.schedule();
    return {
      backups: listBackups(this.options.dataDir).map(publicBackup),
      schedule,
      timeZone: this.options.timeZone,
      nextAt: this.nextAt()?.toISOString() ?? null,
      lastError: schedule.every === 'off' ? null : (this.state()?.lastError ?? null),
      lastRestore: getSetting<BackupsResponse['lastRestore']>(this.db, LAST_RESTORE_KEY) ?? null,
      manualKeep: this.manualKeep,
      second: this.second.get(),
      activeRuns: this.activeRuns(),
    };
  }

  updateSchedule(rawBody: unknown, now = new Date()): BackupsResponse {
    const parsed = UpdateBackupScheduleBody.safeParse(rawBody);
    if (!parsed.success) throw badRequest(parsed.error.issues.map((i) => i.message).join('; '));
    const before = this.schedule();
    const next = { ...before, ...parsed.data };
    setSetting(this.db, SCHEDULE_KEY, next);
    // A new time counts from now, never from the last backup: that could be due at once.
    if (next.every !== before.every || next.weekday !== before.weekday || next.time !== before.time) {
      this.saveState({ since: now.toISOString(), lastError: null });
    }
    return this.get();
  }

  async create(): Promise<BackupsResponse> {
    await this.exclusive(async () => {
      await this.write('manual');
      pruneBackups(this.options.dataDir, 'manual', this.manualKeep);
    });
    void this.copyToSecond();
    return this.get();
  }

  /**
   * A backup from elsewhere, such as from the server Emberline ran on before. Only one that could be
   * restored gets on the list, under the time it was made where its name still says it.
   */
  async upload(name: string, content: Readable, now = new Date()): Promise<BackupsResponse> {
    const dir = backupsDir(this.options.dataDir);
    const partial = path.join(dir, `${UPLOAD}${randomBytes(6).toString('hex')}`);
    mkdirSync(dir, { recursive: true });
    try {
      // What it may take without filling the disk that the live database is on.
      let room = (await freeBytes(dir)) - MIN_FREE_BYTES;
      const count = new Transform({
        transform(chunk: Buffer, _encoding, done) {
          room -= chunk.length;
          done(room < 0 ? new HttpError(413, 'backup_too_large', NO_ROOM) : null, chunk);
        },
      });
      await pipeline(content, count, createWriteStream(partial, { mode: 0o600 }));
      await this.exclusive(async () => {
        assertRestorable(partial);
        const copy = new Database(partial);
        try {
          copy.pragma('journal_mode = DELETE');
        } finally {
          copy.close();
        }
        renameSync(partial, newBackupFile(dir, 'uploaded', madeAt(path.basename(name)) ?? now));
      });
    } catch (error) {
      if (isDiskFull(error)) throw new HttpError(413, 'backup_too_large', NO_ROOM);
      throw error;
    } finally {
      for (const end of ['', '-wal', '-shm', '-journal']) rmSync(`${partial}${end}`, { force: true });
    }
    return this.get();
  }

  async remove(name: string): Promise<BackupsResponse> {
    await this.exclusive(async () => deleteBackup(this.find(name).file));
    return this.get();
  }

  /**
   * A link that works for a few minutes. The file holds the password's hash and the sealed secrets,
   * which no other answer gives out, so a plain GET with the session cookie alone does not get it.
   */
  downloadLink(name: string, now = Date.now()): string {
    this.find(name);
    for (const [token, link] of this.links) if (link.until <= now) this.links.delete(token);
    const token = randomBytes(24).toString('base64url');
    this.links.set(token, { name, until: now + DOWNLOAD_LINK_MS });
    return `/api/backups/download/${token}`;
  }

  linkedBackup(token: string, now = Date.now()): BackupFile {
    const link = this.links.get(token);
    if (!link || link.until <= now) throw notFound('this download link has expired');
    return this.find(link.name);
  }

  /** Prepares the backup for the next start and restarts core. Until then nothing has changed. */
  async restore(name: string, now = new Date()): Promise<RestoreBackupResponse> {
    this.assertFree();
    const source = this.find(name);
    this.assertIdle();
    this.busy = true;
    this.restoring = true;
    let before: string | undefined;
    try {
      before = await this.write('before_restore');
      const chatFiles = path.join(this.options.dataDir, ASSISTANT_FILES_DIR);
      if (existsSync(chatFiles)) linkFolder(chatFiles, chatFilesOf(before));
      await prepareRestore({
        dataDir: this.options.dataDir,
        source,
        live: this.db,
        key: installedSecretsKey(),
        now,
        timeZone: this.options.timeZone,
        assertIdle: () => this.assertIdle(),
      });
    } catch (error) {
      // Nothing changed, so this one leads back to nothing; it would push out one that does.
      if (before) deleteBackup(before);
      this.busy = false;
      this.restoring = false;
      throw error;
    }
    try {
      pruneBackups(this.options.dataDir, 'before_restore', KEPT_BEFORE_RESTORE, source.file);
    } catch (error) {
      // The restore is ready: one backup too many must not stop it half way.
      this.options.log?.('could not delete an old backup', error);
    }
    // From here on core only restarts, so `busy` stays set.
    await this.closeIdleSessions();
    this.options.restart();
    return { at: now.toISOString() };
  }

  /** Makes the scheduled backup once it is due, also one that was missed while core was stopped. */
  async tick(now = new Date()): Promise<void> {
    const next = this.nextAt();
    if (!next || next > now || this.busy) return;
    let lastError: ScheduleState['lastError'] = null;
    try {
      await this.exclusive(async () => {
        await this.write('scheduled');
        pruneBackups(this.options.dataDir, 'scheduled', this.schedule().keep);
      });
    } catch (error) {
      lastError = { at: now.toISOString(), message: (error as Error).message };
      this.options.log?.('the scheduled backup failed', error);
    }
    this.saveState({ since: now.toISOString(), lastError });
    if (lastError) return this.options.failed?.(lastError.message);
    // Told once, until a copy worked again.
    const failedBefore = this.second.get().lastError !== null;
    void this.copyToSecond().then((why) => {
      if (why && !failedBefore) this.options.failed?.(why, true);
    });
  }

  private schedule(): BackupSchedule {
    const stored = BackupSchedule.safeParse(getSetting(this.db, SCHEDULE_KEY));
    return stored.success ? stored.data : DEFAULT_SCHEDULE;
  }

  private state(): ScheduleState | undefined {
    return getSetting<ScheduleState>(this.db, BACKUP_STATE_KEY);
  }

  private saveState(state: ScheduleState): void {
    setSetting(this.db, BACKUP_STATE_KEY, state);
  }

  private nextAt(): Date | null {
    const { every, time, weekday } = this.schedule();
    const since = this.state()?.since;
    if (every === 'off' || !since) return null;
    const [hour, minute] = time.split(':').map(Number);
    const cron = `${minute} ${hour} * * ${every === 'week' ? weekday : '*'}`;
    return computeNextCronDate(cron, new Date(since), this.options.timeZone);
  }

  private find(name: string): BackupFile {
    const found = listBackups(this.options.dataDir).find((b) => b.name === name);
    if (!found) throw notFound('no such backup');
    return found;
  }

  private assertFree(): void {
    if (this.busy) {
      throw conflict('A backup is being made or restored. Try again in a moment.', 'backup_busy');
    }
  }

  /** What a restore would cut off in the middle must not begin while one is prepared. */
  assertNotRestoring(): void {
    if (this.restoring)
      throw conflict('A backup is being restored. Try again once Emberline has restarted.', 'backup_busy');
  }

  private async exclusive<T>(work: () => Promise<T>): Promise<T> {
    this.assertFree();
    this.busy = true;
    try {
      return await work();
    } finally {
      this.busy = false;
    }
  }

  /**
   * Copies the live database page by page, so that core goes on answering meanwhile. The copy gets
   * its name once it is complete. Answers with its path.
   */
  private async write(kind: 'manual' | 'scheduled' | 'before_restore'): Promise<string> {
    const { dataDir } = this.options;
    const dir = backupsDir(dataDir);
    const partial = path.join(dir, 'backup.partial');
    try {
      mkdirSync(dir, { recursive: true });
      rmSync(partial, { force: true });
      await this.db.$client.backup(partial);
      chmodSync(partial, 0o600);
      const copy = new Database(partial);
      try {
        // The copy is marked as a WAL database like its source; a backup is one plain file.
        copy.pragma('journal_mode = DELETE');
      } finally {
        copy.close();
      }
      const file = newBackupFile(dir, kind, new Date());
      renameSync(partial, file);
      return file;
    } catch (error) {
      try {
        rmSync(partial, { force: true });
      } catch {
        // The first failure says more.
      }
      throw new HttpError(500, 'backup_failed', `Could not make the backup: ${(error as Error).message}`);
    }
  }

  /** Runs with an agent at work or waiting for an answer, and those whose checks or merge go on. */
  private activeRuns(): number {
    const ids = this.db
      .select({ id: runs.id })
      .from(runs)
      .where(
        and(
          isNull(runs.endedAt),
          notInArray(runs.state, ['queued', 'done', 'failed']),
          or(notInArray(runs.state, ['rate_limited']), isNotNull(runs.ptydSessionId)),
        ),
      )
      .all()
      .map((r) => r.id);
    const checking = Object.keys(getSetting<Record<string, unknown>>(this.db, PENDING_PIPELINES_KEY) ?? {});
    return new Set([...ids, ...checking]).size;
  }

  private assertIdle(): void {
    const deploying = this.db
      .select({ name: projects.name })
      .from(deployments)
      .innerJoin(projects, eq(projects.id, deployments.projectId))
      .where(inArray(deployments.state, ['sending', 'running']))
      .get();
    if (deploying)
      throw conflict(
        `${deploying.name} is being deployed. Wait until that is over, then restore the backup.`,
        'deploy_busy',
      );
    const count = this.activeRuns();
    if (count === 0) return;
    throw conflict(
      count === 1
        ? `${count} task is still running. Wait for it or stop it, then restore the backup.`
        : `${count} tasks are still running. Wait for them or stop them, then restore the backup.`,
      'runs_active',
    );
  }

  /** Agents that finished and sit at their prompt: the restored database may not know their runs. */
  private async closeIdleSessions(): Promise<void> {
    if (this.ptyd.status !== 'connected') return;
    const idle = this.db
      .select({ session: runs.ptydSessionId })
      .from(runs)
      .where(isNotNull(runs.ptydSessionId))
      .all();
    for (const { session } of idle) {
      try {
        await this.ptyd.get().remove(session!);
      } catch {
        // Gone already, or the runner's connection dropped: the restart must come all the same.
      }
    }
  }
}
