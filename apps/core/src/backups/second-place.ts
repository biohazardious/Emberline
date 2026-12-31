/**
 * The second place of the backups: a folder core can reach, such as a mounted network share, or a
 * folder on one of the person's servers. Emberline deletes there only what it put there itself.
 */
import { createReadStream } from 'node:fs';
import { chmod, copyFile, open, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { BackupPlace, BackupSecondPlace } from '@emberline/protocol';
import { type Db, getSetting, setSetting } from '../db/index.js';
import { takeBackupCommand, dropBackupCommand } from '../deploy/script.js';
import { accessOf, serverRow, serverRows } from '../deploy/servers.js';
import { ServerConnection, SshError } from '../deploy/ssh.js';
import { isDiskFull } from '../disk.js';
import { badRequest, HttpError } from '../errors.js';
import type { BackupFile } from './files.js';

export const SECOND_PLACE_KEY = 'backups.second';
const SEND_SILENCE_MS = 120_000;

interface Copied {
  name: string;
  kind: BackupFile['kind'];
}
interface Stored {
  place: BackupPlace;
  /** Newest first: what Emberline put there and has not deleted. */
  copied: Copied[];
  /** The folder is on another file system than the data: without its mount it is only an empty folder. */
  mounted?: boolean;
  lastAt: string | null;
  lastError: BackupSecondPlace['lastError'];
}

const stored = (db: Db): Stored | null => getSetting<Stored | false>(db, SECOND_PLACE_KEY) || null;

/** Whether the backups go to this server. */
export function keepsBackups(db: Db, serverId: string): boolean {
  const place = stored(db)?.place;
  return place?.kind === 'server' && place.serverId === serverId;
}

export const secondPlaceFails = (db: Db): boolean => Boolean(stored(db)?.lastError);

const failure = (why: string) => new HttpError(409, 'backup_second_place', why);

/** One connection, or one folder, for all the copies of a round. */
interface Way {
  put: (backup: Pick<BackupFile, 'name' | 'file' | 'sizeBytes'>) => Promise<void>;
  drop: (name: string) => Promise<void>;
  close: () => void;
}

function folderWay(folder: string): Way {
  return {
    async put({ name, file }) {
      const partial = path.join(folder, `${name}.partial`);
      try {
        await copyFile(file, partial);
        // A share may keep no permissions of its own.
        await chmod(partial, 0o600).catch(() => undefined);
        const handle = await open(partial, 'r+');
        await handle.sync().finally(() => handle.close());
        await rename(partial, path.join(folder, name));
      } catch (error) {
        await rm(partial, { force: true }).catch(() => undefined);
        throw failure(
          isDiskFull(error)
            ? 'There is no space left in the second place.'
            : `The backup could not be copied to ${folder}: ${(error as Error).message}`,
        );
      }
    },
    drop: (name) => rm(path.join(folder, name), { force: true }),
    close: () => undefined,
  };
}

async function serverWay(
  db: Db,
  place: Extract<BackupPlace, { kind: 'server' }>,
  signal: AbortSignal,
): Promise<Way> {
  const connection = await ServerConnection.open(accessOf(serverRow(db, place.serverId)), signal);
  return {
    async put({ name, file, sizeBytes }) {
      const { code } = await connection.run(takeBackupCommand(place.folder, name, sizeBytes), {
        input: createReadStream(file),
        timeoutMs: SEND_SILENCE_MS,
      });
      if (code !== 0)
        throw failure(
          'The backup could not be written to the server. Check that this login may write to the folder, and that there is space.',
        );
    },
    async drop(name) {
      await connection.run(dropBackupCommand(place.folder, name));
    },
    close: () => connection.close(),
  };
}

export class SecondPlace {
  private readonly stopping = new AbortController();
  private round: Promise<string | null> = Promise.resolve(null);
  private copying = 0;

  constructor(
    private readonly db: Db,
    private readonly dataDir: string,
  ) {}

  stop(): void {
    this.stopping.abort();
  }

  get(): BackupSecondPlace {
    const now = stored(this.db);
    return {
      place: now?.place ?? null,
      servers: serverRows(this.db).map(({ id, name }) => ({ id, name })),
      copying: this.copying > 0,
      copies: now?.copied.length ?? 0,
      lastAt: now?.lastAt ?? null,
      lastError: now?.lastError ?? null,
    };
  }

  /** Tries the place before it keeps it: a wrong one shows now, not after a loss. */
  async set(place: BackupPlace | null): Promise<void> {
    if (!place) return setSetting(this.db, SECOND_PLACE_KEY, false);
    const mounted = place.kind === 'folder' ? await this.tryFolder(place.path) : undefined;
    if (place.kind === 'server') await this.tryServer(place);
    const before = stored(this.db);
    const same = before && JSON.stringify(before.place) === JSON.stringify(place);
    setSetting(this.db, SECOND_PLACE_KEY, {
      place,
      copied: same ? before.copied : [],
      ...(mounted === undefined ? {} : { mounted }),
      lastAt: same ? before.lastAt : null,
      lastError: null,
    } satisfies Stored);
  }

  /** Whether the folder is on a file system of its own. */
  private async tryFolder(folder: string): Promise<boolean> {
    const inside = path.relative(this.dataDir, folder);
    if (inside === '' || (!inside.startsWith('..') && !path.isAbsolute(inside)))
      throw badRequest('This folder is in Emberline’s own data. Choose one on another disk.');
    const at = await stat(folder).catch(() => null);
    if (!at?.isDirectory())
      throw badRequest(
        'Emberline cannot see this folder. In Docker, add it to the core service as a volume first.',
      );
    const probe = path.join(folder, '.emberline-check');
    try {
      await writeFile(probe, '');
      await rm(probe, { force: true });
    } catch (error) {
      throw badRequest(`Emberline cannot write to this folder: ${(error as Error).message}`);
    }
    return at.dev !== (await stat(this.dataDir)).dev;
  }

  private async tryServer(place: Extract<BackupPlace, { kind: 'server' }>): Promise<void> {
    const row = serverRow(this.db, place.serverId);
    let connection: ServerConnection | null = null;
    try {
      connection = await ServerConnection.open(accessOf(row), this.stopping.signal);
      const { code } = await connection.run(takeBackupCommand(place.folder, '.emberline-check', 0), {
        input: '',
        timeoutMs: 30_000,
      });
      if (code !== 0) throw failure('This login may not write to that folder on the server.');
      await connection.run(dropBackupCommand(place.folder, '.emberline-check'));
    } catch (error) {
      if (error instanceof SshError) throw failure(error.message);
      throw error;
    } finally {
      connection?.close();
    }
  }

  /**
   * Copies what is not there yet and deletes what is beyond the number kept, one round after the other.
   * Answers with why it failed, or null. `keep`: how many of each kind.
   */
  copy(list: () => BackupFile[], keep: () => Partial<Record<BackupFile['kind'], number>>): Promise<string | null> {
    if (!stored(this.db)) return Promise.resolve(null);
    this.copying += 1;
    this.round = this.round
      .then(() => this.copyNow(list(), keep()))
      .finally(() => {
        this.copying -= 1;
      });
    return this.round;
  }

  private async copyNow(
    backups: BackupFile[],
    keep: Partial<Record<BackupFile['kind'], number>>,
  ): Promise<string | null> {
    const now = stored(this.db);
    if (!now) return null;
    const { place } = now;
    let way: Way | null = null;
    try {
      const wanted = Object.entries(keep).flatMap(([kind, count]) =>
        backups.filter((b) => b.kind === kind).slice(0, count),
      );
      const missing = wanted.filter((b) => !now.copied.some((c) => c.name === b.name));
      if (missing.length > 0) {
        if (place.kind === 'folder') await this.assertMounted(place.path, now.mounted);
        way =
          place.kind === 'folder'
            ? folderWay(place.path)
            : await serverWay(this.db, place, this.stopping.signal);
        // The newest first: it is worth the most when the round breaks off.
        for (const backup of missing.sort((a, b) => b.createdAt.localeCompare(a.createdAt))) {
          await way.put(backup);
          this.change(place, (s) => ({
            ...s,
            copied: [{ name: backup.name, kind: backup.kind }, ...s.copied].sort((a, b) =>
              b.name.localeCompare(a.name),
            ),
          }));
        }
        for (const [kind, count] of Object.entries(keep)) {
          const old = (stored(this.db)?.copied ?? []).filter((c) => c.kind === kind).slice(count);
          for (const { name } of old) {
            await way.drop(name);
            this.change(place, (s) => ({ ...s, copied: s.copied.filter((c) => c.name !== name) }));
          }
        }
      }
      this.change(place, (s) => ({
        ...s,
        lastAt: missing.length > 0 ? new Date().toISOString() : s.lastAt,
        lastError: null,
      }));
      return null;
    } catch (error) {
      if (this.stopping.signal.aborted) return null;
      const message = (error as Error).message;
      this.change(place, (s) => ({ ...s, lastError: { at: new Date().toISOString(), message } }));
      return message;
    } finally {
      way?.close();
    }
  }

  /** The person may have chosen another place meanwhile, whose record is not touched. */
  private change(place: BackupPlace, next: (now: Stored) => Stored): void {
    const now = stored(this.db);
    if (now && JSON.stringify(now.place) === JSON.stringify(place))
      setSetting(this.db, SECOND_PLACE_KEY, next(now));
  }

  private async assertMounted(folder: string, mounted: boolean | undefined): Promise<void> {
    const at = await stat(folder).catch(() => null);
    if (!at?.isDirectory() || (mounted && at.dev === (await stat(this.dataDir)).dev))
      throw failure(`${folder} is not connected now, so the backup was not copied there.`);
  }
}
