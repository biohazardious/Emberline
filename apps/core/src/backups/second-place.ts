/**
 * The second place of the backups: a folder core can reach, such as a mounted network share, or a
 * folder on one of the person's servers. Emberline deletes there only what it put there itself.
 */
import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { chmod, copyFile, open, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Transform, type Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { BackupPlace, BackupSecondPlace } from '@emberline/protocol';
import { type Db, getSetting, setSetting } from '../db/index.js';
import { dropBackupCommand, giveBackupCommand, listBackupsCommand, takeBackupCommand } from '../deploy/script.js';
import { accessOf, serverRow, serverRows } from '../deploy/servers.js';
import { ServerConnection, SshError } from '../deploy/ssh.js';
import { isDiskFull } from '../disk.js';
import { badRequest, HttpError } from '../errors.js';
import { bundleName, codeProjects, codeState, withBundle } from './code.js';
import type { BackupFile } from './files.js';

export const SECOND_PLACE_KEY = 'backups.second';
const SEND_SILENCE_MS = 120_000;

interface Copied {
  name: string;
  kind: BackupFile['kind'];
}
interface Stored {
  place: BackupPlace;
  /** Newest first: what Emberline put there and has not deleted, as far as the last round saw. */
  copied: Copied[];
  /** The folder is on another file system than the data: without its mount it is only an empty folder. */
  mounted?: boolean;
  /** Absent in a place chosen before code could go there: it does not. */
  code?: boolean;
  /** By project: the file there and the state of its branches and tags. */
  bundles?: Record<string, { name: string; state: string }>;
  /** The server may be another machine since: what is there has to be looked up. New each time. */
  moved?: string;
  lastAt: string | null;
  lastError: BackupSecondPlace['lastError'];
  /** The person was told of this error. */
  told?: boolean;
}

const stored = (db: Db): Stored | null => getSetting<Stored | false>(db, SECOND_PLACE_KEY) || null;

/** The server the backups go to; null when they go to a folder or nowhere. */
export function secondPlaceServer(db: Db): string | null {
  const place = stored(db)?.place;
  return place?.kind === 'server' ? place.serverId : null;
}

/** Whether the backups go to this server. */
export const keepsBackups = (db: Db, serverId: string): boolean => secondPlaceServer(db) === serverId;

/** The server has another address or another key, so the copies may not be on it. */
export function secondPlaceMoved(db: Db, serverId: string): void {
  const now = stored(db);
  if (now && keepsBackups(db, serverId)) setSetting(db, SECOND_PLACE_KEY, { ...now, moved: randomUUID() });
}

export const secondPlaceFails = (db: Db): boolean => Boolean(stored(db)?.lastError);

const CODE_FILE = /^emberline-code-[^/'\\!\p{Cc}]+\.bundle$/u;
/** A project's code in the second place, whichever Emberline put it there. */
export interface StoredBundle {
  name: string;
  sizeBytes: number;
  at: string | null;
}

const failure = (why: string) => new HttpError(409, 'backup_second_place', why);

/** One connection, or one folder, for all the copies of a round. */
interface Way {
  names: () => Promise<Set<string>>;
  put: (backup: Pick<BackupFile, 'name' | 'file' | 'sizeBytes'>) => Promise<void>;
  drop: (name: string) => Promise<void>;
  close: () => void;
}

function folderWay(folder: string): Way {
  return {
    names: async () => new Set(await readdir(folder)),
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

/** Emberline's files in the folder of a server. */
async function listed(connection: ServerConnection, folder: string): Promise<StoredBundle[]> {
  const { out } = await connection.run(listBackupsCommand(folder));
  const files = /emberline:files\n([^]*)emberline:end/.exec(out)?.[1];
  if (files === undefined) throw failure('The folder for the copies cannot be read on the server.');
  return files.split('\n').flatMap((line) => {
    const [, size, time, name] = /^\s*(\d+) (\d+) (.+)$/.exec(line) ?? [];
    if (!name) return [];
    const at = Number(time) > 0 ? new Date(Number(time) * 1000).toISOString() : null;
    return [{ name, sizeBytes: Number(size), at }];
  });
}

async function serverWay(
  db: Db,
  place: Extract<BackupPlace, { kind: 'server' }>,
  signal: AbortSignal,
): Promise<Way> {
  const connection = await ServerConnection.open(accessOf(serverRow(db, place.serverId)), signal);
  return {
    names: async () => new Set((await listed(connection, place.folder)).map((f) => f.name)),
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
    private readonly workspacesDir: string,
  ) {}

  stop(): void {
    this.stopping.abort();
  }

  get(): BackupSecondPlace {
    const now = stored(this.db);
    const all = codeProjects(this.db);
    const copied = all.filter(({ id }) => !now?.moved && now?.bundles?.[id]);
    return {
      place: now?.place ?? null,
      servers: serverRows(this.db).map(({ id, name }) => ({ id, name })),
      copying: this.copying > 0,
      copies: now?.moved ? 0 : (now?.copied.length ?? 0),
      code: now?.code ?? false,
      codeCopies: copied.length,
      onlyHere: all.filter((p) => !p.published && !copied.includes(p)).map((p) => p.name),
      lastAt: now?.moved ? null : (now?.lastAt ?? null),
      lastError: now?.lastError ?? null,
    };
  }

  /** Tries the place before it keeps it: a wrong one shows now, not after a loss. */
  async set(place: BackupPlace | null, code?: boolean): Promise<void> {
    if (!place) return setSetting(this.db, SECOND_PLACE_KEY, false);
    const mounted = place.kind === 'folder' ? await this.tryFolder(place.path) : undefined;
    if (place.kind === 'server') await this.tryServer(place);
    const before = stored(this.db);
    const same = before && JSON.stringify(before.place) === JSON.stringify(place);
    setSetting(this.db, SECOND_PLACE_KEY, {
      place,
      copied: same ? before.copied : [],
      ...(mounted === undefined ? {} : { mounted }),
      code: code ?? (before ? before.code === true : true),
      bundles: same ? before.bundles : {},
      lastAt: same ? before.lastAt : null,
      lastError: null,
    } satisfies Stored);
  }

  /** Whether the person has to be told of the last error; only once, until a copy worked again. */
  tellOnce(): boolean {
    const now = stored(this.db);
    if (now?.told) return false;
    if (now?.lastError) setSetting(this.db, SECOND_PLACE_KEY, { ...now, told: true });
    return true;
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
    this.round = this.round.then(async () => {
      try {
        return await this.copyNow(list(), keep());
      } catch (error) {
        // Never rejected, or no later round would begin.
        return (error as Error).message;
      } finally {
        this.copying -= 1;
      }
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
    const open = async (): Promise<Way> => {
      if (way) return way;
      if (place.kind === 'folder') await this.assertMounted(place.path, now.mounted);
      way =
        place.kind === 'folder'
          ? folderWay(place.path)
          : await serverWay(this.db, place, this.stopping.signal);
      return way;
    };
    try {
      const wanted = Object.entries(keep).flatMap(([kind, count]) =>
        backups.filter((b) => b.kind === kind).slice(0, count),
      );
      // Somebody may have deleted copies there, or put in another disk: what is gone is copied again.
      const known = now.moved || now.copied.length > 0 || Object.keys(now.bundles ?? {}).length > 0;
      if (known && (wanted.length > 0 || now.code)) await this.lookUp(now.moved, place, await open());
      const there = stored(this.db)?.copied ?? [];
      const missing = wanted.filter((b) => !there.some((c) => c.name === b.name));
      if (missing.length > 0) {
        const to = await open();
        // The newest first: it is worth the most when the round breaks off.
        for (const backup of missing.sort((a, b) => b.createdAt.localeCompare(a.createdAt))) {
          await to.put(backup);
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
            await to.drop(name);
            this.change(place, (s) => ({ ...s, copied: s.copied.filter((c) => c.name !== name) }));
          }
        }
      }
      const code = now.code ? await this.copyCode(place, open) : { copied: 0, failed: null };
      this.change(place, (s) => ({
        ...s,
        lastAt: missing.length + code.copied > 0 ? new Date().toISOString() : s.lastAt,
        lastError: code.failed ? { at: new Date().toISOString(), message: code.failed } : null,
        told: code.failed !== null && s.told,
      }));
      return code.failed;
    } catch (error) {
      if (this.stopping.signal.aborted) return null;
      const message = (error as Error).message;
      this.change(place, (s) => ({ ...s, lastError: { at: new Date().toISOString(), message } }));
      return message;
    } finally {
      (way as Way | null)?.close();
    }
  }

  /** Forgets the copies that are not in the place as it is now. */
  private async lookUp(moved: string | undefined, place: BackupPlace, way: Way): Promise<void> {
    const names = await way.names();
    this.change(place, ({ moved: latest, ...s }) => ({
      ...s,
      // It moved again meanwhile: the next round looks there.
      ...(latest === moved ? {} : { moved: latest }),
      copied: s.copied.filter((c) => names.has(c.name)),
      bundles: Object.fromEntries(Object.entries(s.bundles ?? {}).filter(([, b]) => names.has(b.name))),
    }));
  }

  /** Copies each project whose branches or tags changed. One that cannot be packed does not stop the others. */
  private async copyCode(
    place: BackupPlace,
    open: () => Promise<Way>,
  ): Promise<{ copied: number; failed: string | null }> {
    let copied = 0;
    let failed: string | null = null;
    for (const project of codeProjects(this.db)) {
      if (this.stopping.signal.aborted) break;
      // Of a place that fails, the next project would fail as well.
      let placeFailed = false;
      try {
        const state = await codeState(project);
        const name = bundleName(project);
        const before = stored(this.db)?.bundles?.[project.id];
        if (!state || (before?.state === state && before.name === name)) continue;
        await withBundle(this.workspacesDir, project, async ({ file, size }) => {
          placeFailed = true;
          await (await open()).put({ name, file, sizeBytes: size });
          placeFailed = false;
        });
        copied += 1;
        this.change(place, (s) => ({ ...s, bundles: { ...s.bundles, [project.id]: { name, state } } }));
      } catch (error) {
        if (placeFailed) throw error;
        failed ??= `The Git history of ${project.name} could not be copied: ${(error as Error).message}`;
      }
    }
    return { copied, failed };
  }

  /** The code copies that are there now, the newest first. */
  async bundles(): Promise<StoredBundle[]> {
    const now = stored(this.db);
    if (!now) return [];
    const found: StoredBundle[] = [];
    if (now.place.kind === 'folder') {
      const folder = now.place.path;
      const names = await readdir(folder).catch(() => {
        throw failure(`${folder} is not connected now.`);
      });
      for (const name of names.filter((n) => CODE_FILE.test(n))) {
        const at = await stat(path.join(folder, name)).catch(() => null);
        if (at?.isFile()) found.push({ name, sizeBytes: at.size, at: at.mtime.toISOString() });
      }
    } else {
      const { folder } = now.place;
      const files = await this.onServer(now.place, (c) => listed(c, folder));
      found.push(...files.filter((f) => CODE_FILE.test(f.name)));
    }
    return found.sort((a, b) => (b.at ?? '').localeCompare(a.at ?? ''));
  }

  /** Writes a copy to `output`, whole or not at all. */
  async read({ name, sizeBytes }: StoredBundle, output: Writable): Promise<void> {
    const place = stored(this.db)?.place;
    if (!place || !CODE_FILE.test(name)) throw failure('This copy is not in the second place any more.');
    let bytes = 0;
    const counted = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        bytes += chunk.length;
        done(null, chunk);
      },
    });
    const { signal } = this.stopping;
    if (place.kind === 'folder')
      await pipeline(createReadStream(path.join(place.path, name)), counted, output, { signal });
    else
      await Promise.all([
        pipeline(counted, output, { signal }),
        this.onServer(place, (c) =>
          c.run(giveBackupCommand(place.folder, name), { output: counted, timeoutMs: SEND_SILENCE_MS }),
        ).catch((error: Error) => {
          counted.destroy(error);
          throw error;
        }),
      ]);
    if (bytes !== sizeBytes) throw failure('The copy did not arrive whole. Try again.');
  }

  private async onServer<T>(
    place: Extract<BackupPlace, { kind: 'server' }>,
    use: (connection: ServerConnection) => Promise<T>,
  ): Promise<T> {
    let connection: ServerConnection | null = null;
    try {
      connection = await ServerConnection.open(
        accessOf(serverRow(this.db, place.serverId)),
        this.stopping.signal,
      );
      return await use(connection);
    } catch (error) {
      if (error instanceof SshError) throw failure(error.message);
      throw error;
    } finally {
      connection?.close();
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
