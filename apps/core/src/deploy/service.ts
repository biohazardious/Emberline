/**
 * Deploying a project to the person's own server: core sends the files of one commit, and a script
 * on the server puts them in place, starts them, and brings the version from before back when that
 * fails. Only `deploy` changes what runs there. A person asks for it each time, except at a place they
 * let take the newest version after each merge (`afterMerge`).
 */
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { createGzip } from 'node:zlib';
import {
  DEPLOY_PLACES_MAX,
  DeployBody,
  type DeployChanges,
  type Deployment,
  type DeploymentLog,
  type DeployServer,
  DeployPlace,
  type DeployServerCheck,
  type DeployTarget,
  type DeployView,
  type DeployWait,
  SetDeployPlaceBody,
} from '@emberline/protocol';
import { and, desc, eq, inArray, isNull, not, or, type SQL } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { readProjectSettings, writeProjectSettings } from '../db/project-settings.js';
import { deployments, projects } from '../db/schema.js';
import { conflict, HttpError, isCommandsUnavailable, notFound } from '../errors.js';
import { KeyedMutex } from '../keyed-mutex.js';
import { realGit } from '../repository/git.js';
import { knownSecrets } from '../secrets/known.js';
import { maskSecrets } from '../secrets/patterns.js';
import { stripControlChars } from '../text/control-chars.js';
import { readDemoBuilds } from '../factory/demo-builds.js';
import { changesBetween } from './changes.js';
import { filesOfCommit, missingOfCommit } from './files.js';
import {
  cleanCommand,
  COMMAND_SECONDS,
  type Look,
  lookCommand,
  putCommand,
  readLook,
  runScript,
  startCommand,
} from './script.js';
import {
  accessOf,
  checkServer,
  createServer,
  deleteServer,
  renewKey,
  serverRow,
  serverRows,
  shownServer,
  trustServer,
  updateServer,
} from './servers.js';
import { keepsBackups, secondPlaceMoved } from '../backups/second-place.js';
import { ServerConnection } from './ssh.js';

export type DeploymentRow = typeof deployments.$inferSelect;

const SHOWN = 10;
/** The command twice, the checks, and time to put files in place. */
const FOLLOW_MS = (2 * COMMAND_SECONDS + 15 * 60) * 1000;
/** A script that was started writes its first line at once. */
const BEGIN_MS = 20_000;
const RECONNECT_MS = 15_000;
const OPEN = ['sending', 'running'] as const;
const COMPOSE_FILE = /^(?:docker-)?compose\.ya?ml$/;
const PHASES = ['files', 'command', 'check', 'back'] as const;

export interface DeployDeps {
  db: Db;
  /** How long to wait before looking at the server again. */
  pollMs?: number;
  /** Shorter limits for tests. */
  limits?: { commandSeconds?: number; checkSeconds?: number };
  log?: (message: string, error: unknown) => void;
  /** Throws while Emberline is about to restart. */
  assertMayStart?: () => void;
}

interface DeployEvents {
  change: [projectId: string];
  /** A deploy is over, well or not. */
  ended: [deployment: DeploymentRow];
  /** The newest version does not go to a place by itself, and a person should know. */
  held: [held: { projectId: string; commit: string; place: string; wait: 'checks_failed' | 'missing' }];
}

type Spot = Pick<DeployTarget, 'serverId' | 'folder'>;
const sameSpot = (a: { serverId: string | null; folder: string }, b: Spot): boolean =>
  a.serverId === b.serverId && a.folder === b.folder;
const sameName = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

const shown = (row: DeploymentRow, places: readonly DeployPlace[]): Deployment => ({
  id: row.id,
  projectId: row.projectId,
  serverName: row.serverName,
  place: places.find((place) => sameSpot(row, place))?.name ?? null,
  commit: row.commit,
  subject: row.subject,
  state: row.state,
  phase: row.phase,
  left: row.left,
  error: row.error,
  missing: row.missing,
  hasLog: row.log !== '',
  createdAt: row.createdAt.toISOString(),
  finishedAt: row.finishedAt?.toISOString() ?? null,
});

/** Why it failed, in words for the person. */
function reasonOf({ reason, detail }: Look): string {
  switch (reason) {
    case 'busy':
      return 'Another deploy to this folder is going on.';
    case 'stopped':
      return 'The server stopped in the middle of it.';
    case 'archive':
      return 'The files did not arrive whole.';
    case 'folder':
      return `On the server this is a folder, but in the project it is a file: ${detail ?? ''}`;
    case 'backup':
      return 'The files that are there could not be saved first, so nothing was replaced.';
    case 'files':
      return 'The files could not be put in place.';
    case 'command':
      return detail === '124' || detail === '143'
        ? 'The command took too long and was stopped.'
        : `The command failed (exit code ${detail ?? 1}).`;
    case 'check':
      return 'The address did not answer.';
    default:
      return 'The deploy failed on the server.';
  }
}

export class DeployService extends EventEmitter<DeployEvents> {
  /** One decision about a project at a time, so that two clicks do not deploy twice. */
  private readonly deciding = new KeyedMutex();
  private readonly pollMs: number;
  private readonly stopping = new AbortController();
  private readonly db: Db;

  constructor(private readonly deps: DeployDeps) {
    super();
    this.db = deps.db;
    this.pollMs = deps.pollMs ?? 2_000;
    // The next place, where one deploy is over.
    this.on('ended', ({ projectId }) => void this.goOn(projectId));
  }

  /** Goes on following what runs on a server; what was still being sent did not arrive. */
  start(): void {
    const rows = this.db
      .select()
      .from(deployments)
      .where(inArray(deployments.state, [...OPEN]))
      .all();
    for (const row of rows)
      if (row.state === 'running') this.run(row.id, () => this.follow(row.id));
      else this.fail(row.id, 'untouched', 'Emberline restarted before everything was sent.');
  }

  stop(): void {
    this.stopping.abort();
  }

  private get stopped(): boolean {
    return this.stopping.signal.aborted;
  }

  // Servers

  servers(): DeployServer[] {
    const used = this.db
      .select({ id: projects.id, name: projects.name })
      .from(projects)
      .all()
      .map(({ id, name }) => ({ name, serverIds: this.places(id).map((place) => place.serverId) }));
    return serverRows(this.db).map((row) =>
      shownServer(
        row,
        used.filter((x) => x.serverIds.includes(row.id)).map((x) => x.name),
      ),
    );
  }

  private shownServer(id: string): DeployServer {
    return this.servers().find((server) => server.id === id)!;
  }

  addServer(input: unknown): DeployServer {
    return this.shownServer(createServer(this.db, input).id);
  }

  /** What runs on a server is followed through its row. */
  private assertServerIdle(id: string): void {
    const open = this.db
      .select({ id: deployments.id })
      .from(deployments)
      .where(and(eq(deployments.serverId, id), inArray(deployments.state, [...OPEN])))
      .get();
    if (open) throw conflict('Wait until the deploy to this server is over.', 'deploy_busy');
  }

  updateServer(id: string, input: unknown): DeployServer {
    this.assertServerIdle(id);
    const before = serverRow(this.db, id);
    const { host, port } = updateServer(this.db, id, input);
    if (host !== before.host || port !== before.port) secondPlaceMoved(this.db, id);
    return this.shownServer(id);
  }

  renewKey(id: string): DeployServer {
    this.assertServerIdle(id);
    renewKey(this.db, id);
    return this.shownServer(id);
  }

  removeServer(id: string): void {
    this.assertServerIdle(id);
    if (keepsBackups(this.db, id))
      throw conflict(
        'Emberline’s backups are copied to this server. Choose another place in Settings, under Backups, first.',
        'deploy_server_backups',
      );
    deleteServer(this.db, id);
  }

  checkServer(id: string): Promise<DeployServerCheck> {
    return checkServer(this.db, id);
  }

  trustServer(id: string, input: unknown): Promise<DeployServerCheck> {
    this.assertServerIdle(id);
    const { hostKey } = serverRow(this.db, id);
    const trusted = trustServer(this.db, id, input);
    // The same address with another key: it may have been set up anew.
    if (hostKey && hostKey !== trusted.hostKey) secondPlaceMoved(this.db, id);
    return checkServer(this.db, id);
  }

  // A project's places

  private project(projectId: string) {
    const row = this.db.select().from(projects).where(eq(projects.id, projectId)).get();
    if (!row) throw notFound('no such project');
    return row;
  }

  /** Without those whose server was removed. */
  places(projectId: string): DeployPlace[] {
    const { deploy } = readProjectSettings(this.db, projectId);
    if (!deploy) return [];
    const names = new Map(serverRows(this.db).map((row) => [row.id, row.name]));
    // Before a project could have several places it had one without a name.
    const old = Array.isArray(deploy) ? null : (deploy as Partial<DeployTarget>);
    const stored: unknown[] = old
      ? [{ ...old, id: 'first', name: names.get(old.serverId ?? '') }]
      : (deploy as unknown[]);
    return stored.flatMap((entry) => {
      const { data } = DeployPlace.safeParse(entry);
      return data && names.has(data.serverId) ? [data] : [];
    });
  }

  /** What the places are called, and their servers: all that a model is told of them. */
  placeNames(projectId: string): { name: string; server: string }[] {
    return this.places(projectId).map(({ name, serverId }) => ({
      name,
      server: serverRow(this.db, serverId).name,
    }));
  }

  /** The place the person means: the one of that name, or the only one there is. */
  meant(projectId: string, name: string | null | undefined): DeployPlace | null {
    const places = this.places(projectId);
    if (name) return places.find((place) => sameName(place.name, name)) ?? null;
    return places.length === 1 ? places[0]! : null;
  }

  async setPlace(projectId: string, input: unknown): Promise<DeployView> {
    const { id, place } = SetDeployPlaceBody.parse(input);
    this.project(projectId);
    await this.deciding.run(projectId, async () => {
      this.assertIdle(projectId);
      const places = this.places(projectId);
      if (id !== null && !places.some((x) => x.id === id))
        throw conflict('The place has changed since you looked. Look at it again.', 'deploy_moved');
      const rest = places.filter((x) => x.id !== id);
      if (place) {
        serverRow(this.db, place.serverId);
        if (rest.length >= DEPLOY_PLACES_MAX)
          throw conflict(`A project has at most ${DEPLOY_PLACES_MAX} places.`, 'deploy_too_many_places');
        if (rest.some((x) => sameName(x.name, place.name)))
          throw conflict('Another place of this project has this name already.', 'deploy_name_taken');
        if (rest.some((x) => sameSpot(x, place)))
          throw conflict('Another place of this project uses this folder already.', 'deploy_folder_taken');
        const others = this.db.select({ id: projects.id, name: projects.name }).from(projects).all();
        for (const other of others)
          if (other.id !== projectId && this.places(other.id).some((x) => sameSpot(x, place)))
            throw conflict(`This folder belongs to another project: ${other.name}`, 'deploy_folder_taken');
      }
      const deploy = !place
        ? rest
        : id === null
          ? [...places, { ...place, id: randomUUID() }]
          : places.map((x) => (x.id === id ? { ...place, id } : x));
      writeProjectSettings(this.db, projectId, { deploy });
    });
    this.emit('change', projectId);
    return this.view(projectId);
  }

  /** The newest commit of the branch that is deployed. */
  private async tip(projectId: string): Promise<{ commit: string; subject: string } | null> {
    const { path, defaultBranch } = this.project(projectId);
    try {
      const { stdout } = await realGit(
        ['log', '-1', '--no-show-signature', '--format=%H%x00%s', `refs/heads/${defaultBranch}`, '--'],
        path,
      );
      const [commit = '', subject = ''] = stdout.trim().split('\0');
      return commit ? { commit, subject: subject.slice(0, 200) } : null;
    } catch (error) {
      if (isCommandsUnavailable(error)) throw error;
      return null;
    }
  }

  // Deploying after a merge

  /** The projects whose newest version goes to the places that take it by themselves. */
  private readonly going = new Set<string>();

  /** After a merge, and once the project's build and tests ran on it. */
  async afterMerge(projectId: string): Promise<void> {
    this.going.add(projectId);
    await this.goOn(projectId);
  }

  private newestAt(
    projectId: string,
    { serverId, folder }: Spot,
    ...where: SQL[]
  ): DeploymentRow | undefined {
    return this.db
      .select()
      .from(deployments)
      .where(
        and(
          eq(deployments.projectId, projectId),
          eq(deployments.serverId, serverId),
          eq(deployments.folder, folder),
          ...where,
        ),
      )
      .orderBy(desc(deployments.id))
      .limit(1)
      .get();
  }

  /** Why the newest version does not go to this place by itself; null: nothing is in its way. */
  private async waitOf(
    projectId: string,
    place: DeployPlace,
    next: { commit: string },
  ): Promise<DeployWait | null> {
    if (this.newestAt(projectId, place)?.state === 'failed') return 'failed';
    const build = readDemoBuilds(this.db, projectId).main;
    if (build?.commit !== next.commit) return 'unchecked';
    if (!build.ok) return 'checks_failed';
    return (await this.missingOf(projectId, next.commit)).length > 0 ? 'missing' : null;
  }

  /**
   * Brings the newest version to the next place that takes it by itself. One after the other, in
   * their order: where one does not get it, the ones after it wait too.
   */
  private async goOn(projectId: string): Promise<void> {
    if (!this.going.has(projectId) || this.stopped) return;
    try {
      const next = await this.tip(projectId);
      const live = eq(deployments.state, 'live');
      const place =
        next &&
        this.places(projectId).find(
          (x) => x.auto && this.newestAt(projectId, x, live)?.commit !== next.commit,
        );
      const wait = place && (await this.waitOf(projectId, place, next));
      if (!place || wait) {
        this.going.delete(projectId);
        if (place && (wait === 'checks_failed' || wait === 'missing'))
          this.emit('held', { projectId, commit: next.commit, place: place.name, wait });
        return;
      }
      const { serverId, folder, command } = place;
      await this.deploy(projectId, { commit: next.commit, serverId, folder, command });
    } catch (error) {
      // A deploy that goes on ends, and then this one comes again.
      if (error instanceof HttpError && error.code === 'deploy_busy') return;
      this.going.delete(projectId);
      this.deps.log?.(`project ${projectId} could not be deployed after a merge`, error);
    }
  }

  /** What a deploy of the newest commit would leave out; a commit never changes, so it is read once. */
  private readonly missing = new Map<string, { commit: string; files: string[] }>();

  private async missingOf(projectId: string, commit: string): Promise<string[]> {
    const known = this.missing.get(projectId);
    if (known?.commit === commit) return known.files;
    try {
      const files = await missingOfCommit(this.project(projectId).path, commit);
      this.missing.set(projectId, { commit, files });
      return files;
    } catch (error) {
      if (isCommandsUnavailable(error)) throw error;
      // The deploy itself says what is wrong with the commit.
      return [];
    }
  }

  private async suggestedCommand(projectId: string, commit: string): Promise<string> {
    const { stdout } = await realGit(['ls-tree', '--name-only', '-z', commit], this.project(projectId).path);
    return stdout.split('\0').some((name) => COMPOSE_FILE.test(name)) ? 'docker compose up -d --build' : '';
  }

  async view(projectId: string): Promise<DeployView> {
    const { defaultBranch } = this.project(projectId);
    const next = await this.tip(projectId);
    const places = this.places(projectId);
    const newest = (count: number, ...where: (SQL | undefined)[]) =>
      this.db
        .select()
        .from(deployments)
        .where(and(eq(deployments.projectId, projectId), ...where))
        .orderBy(desc(deployments.id))
        .limit(count)
        .all()
        .map((row) => shown(row, places));
    const at = ({ serverId, folder }: Spot) =>
      and(eq(deployments.serverId, serverId), eq(deployments.folder, folder));
    const anywhere = or(...places.map(at));
    return {
      servers: serverRows(this.db).map(({ id, name }) => ({ id, name })),
      places: await Promise.all(
        places.map(async (place) => {
          const live = newest(1, at(place), eq(deployments.state, 'live'))[0] ?? null;
          const due = place.auto && next !== null && live?.commit !== next.commit;
          return {
            ...place,
            live,
            deployments: newest(SHOWN, at(place)),
            waits: due ? await this.waitOf(projectId, place, next) : null,
          };
        }),
      ),
      suggestedCommand: next ? await this.suggestedCommand(projectId, next.commit) : '',
      branch: defaultBranch,
      next: next && { ...next, missing: await this.missingOf(projectId, next.commit) },
      // The server of a row is null once it was removed.
      elsewhere: newest(SHOWN, anywhere && or(isNull(deployments.serverId), not(anywhere))),
    };
  }

  changes(projectId: string, from: unknown, to: unknown): Promise<DeployChanges> {
    return changesBetween(this.db, this.project(projectId), from, to);
  }

  // Deploying

  private row(id: number): DeploymentRow | undefined {
    return this.db.select().from(deployments).where(eq(deployments.id, id)).get();
  }

  result(id: number): Deployment | null {
    const row = this.row(id);
    return row ? shown(row, this.places(row.projectId)) : null;
  }

  logOf(projectId: string, id: number): DeploymentLog {
    const row = this.row(id);
    if (row?.projectId !== projectId) throw notFound('no such deploy');
    return { text: row.log };
  }

  private assertIdle(projectId: string): void {
    const open = this.db
      .select({ id: deployments.id })
      .from(deployments)
      .where(and(eq(deployments.projectId, projectId), inArray(deployments.state, [...OPEN])))
      .get();
    if (open) throw conflict('This project is being deployed already.', 'deploy_busy');
  }

  /**
   * The person's yes to this commit at this place: the newest one, or an earlier one that ran at one
   * of the project's places before, so that what was tried at one of them can go to another. `link` stores whose yes it was in one step with it, so that a restart repeats nothing.
   */
  async deploy(projectId: string, input: unknown, link?: (id: number) => void): Promise<Deployment> {
    const { commit, serverId, folder, command } = DeployBody.parse(input);
    return this.deciding.run(projectId, async () => {
      this.assertIdle(projectId);
      const { path, slug, defaultBranch } = this.project(projectId);
      const places = this.places(projectId);
      if (places.length === 0) throw conflict('Choose a server for this project first.', 'deploy_no_target');
      const target = places.find((place) => sameSpot(place, { serverId, folder }));
      if (!target)
        throw conflict('The place has changed since you looked. Look at it again.', 'deploy_moved');
      if (command !== undefined && target.command !== command)
        throw conflict('The command has changed since you looked. Look at it again.', 'deploy_moved');
      const tip = await this.tip(projectId);
      const earlier = this.db
        .select()
        .from(deployments)
        .where(
          and(
            eq(deployments.projectId, projectId),
            eq(deployments.state, 'live'),
            eq(deployments.commit, commit),
          ),
        )
        .get();
      if (tip?.commit !== commit && !earlier)
        throw conflict(`${defaultBranch} has changed since you looked. Look at it again.`, 'deploy_moved');
      this.deps.assertMayStart?.();
      const row = this.db.transaction(() => {
        const added = this.db
          .insert(deployments)
          .values({
            projectId,
            job: `d-${randomUUID()}`,
            serverId,
            serverName: serverRow(this.db, serverId).name,
            folder,
            commit,
            subject: tip?.commit === commit ? tip.subject : earlier!.subject,
            state: 'sending',
            createdAt: new Date(),
          })
          .returning()
          .get();
        link?.(added.id);
        return added;
      });
      this.emit('change', projectId);
      this.run(row.id, async () => {
        await this.send(row, target, path, slug);
        await this.follow(row.id);
      });
      return shown(row, places);
    });
  }

  private run(id: number, work: () => Promise<void>): void {
    void work().catch((error: unknown) => {
      if (this.stopped) return;
      this.deps.log?.(`deployment ${id} failed`, error);
      const row = this.row(id);
      if (row?.state === 'sending') this.fail(id, 'untouched', (error as Error).message);
      else if (row?.state === 'running') this.fail(id, 'unknown', (error as Error).message);
    });
  }

  private connect(row: DeploymentRow): Promise<ServerConnection> {
    if (row.serverId === null) throw notFound('no such server');
    return ServerConnection.open(accessOf(serverRow(this.db, row.serverId)), this.stopping.signal);
  }

  private async send(row: DeploymentRow, target: DeployTarget, path: string, slug: string): Promise<void> {
    const { job, folder, commit } = row;
    const connection = await this.connect(row);
    const put = async (file: string, input: string | Readable) => {
      const { code } = await connection.run(putCommand(folder, job, file), { input });
      if (code !== 0)
        throw conflict(
          'The files could not be written to the server. Check that this login may write to the folder, and that there is space.',
          'deploy_unwritable',
        );
    };
    try {
      const files = await filesOfCommit(path, commit);
      await put('run.sh', runScript({ job, target, commit, project: slug }, this.deps.limits));
      await put('list', files.paths.map((name) => `./${name}\n`).join(''));
      const lfs: string[] = [];
      const source = Readable.from(files.tar(lfs));
      const packed = createGzip();
      source.on('error', (error) => packed.destroy(error));
      packed.on('close', () => source.destroy());
      await put('files.tgz', source.pipe(packed));
      const missing = [...files.submodules, ...lfs];
      if (missing.length > 0)
        await put(
          'log',
          `Not sent, because the commit holds only a reference to them:\n${missing.map((x) => `- ${x}\n`).join('')}\n`,
        );
      // From here on the server decides how it ends.
      this.change(row.id, { state: 'running', phase: 'files', missing });
      const said = await connection.run(startCommand(folder, job, 'go')).catch(() => null);
      // No answer tells nothing: it may have started. follow() looks at the server over a new connection.
      if (said && !said.out.includes('emberline:started'))
        throw conflict('The deploy could not start on the server.');
    } catch (error) {
      if (this.row(row.id)?.state === 'sending')
        await connection.run(cleanCommand(folder, job)).catch(() => undefined);
      throw error;
    } finally {
      connection.close();
    }
  }

  /** Looks until it is over, whatever happens to the connection. */
  private async follow(id: number): Promise<void> {
    const until = Date.now() + FOLLOW_MS;
    let begin = Date.now() + BEGIN_MS;
    let rescued = 0;
    let connection: ServerConnection | null = null;
    try {
      while (!this.stopped) {
        const row = this.row(id);
        if (row?.state !== 'running') return;
        let look: Look | null = null;
        try {
          if (!connection || connection.closed) connection = await this.connect(row);
          look = readLook((await connection.run(lookCommand(row.folder, row.job))).out);
        } catch (error) {
          connection?.close();
          connection = null;
          if (this.stopped) return;
          if (Date.now() > until)
            return this.fail(id, 'unknown', `Emberline cannot see how it ended: ${(error as Error).message}`);
          await this.wait(Math.max(this.pollMs, this.pollMs < 1_000 ? 0 : RECONNECT_MS));
          begin = Date.now() + BEGIN_MS;
          continue;
        }
        if (look) this.note(row, look);
        if (look?.phase === 'end') {
          if (look.left === 'live') this.finish(id, { state: 'live' });
          else this.fail(id, leftOf(look.left), reasonOf(look));
          await connection.run(cleanCommand(row.folder, row.job)).catch(() => undefined);
          return;
        }
        if (look?.alive === 'gone')
          return this.fail(id, 'unknown', 'Its folder on the server is not there any more.');
        const late = Date.now() > until || (look?.alive === 'new' && Date.now() > begin);
        if (look?.alive === 'no' || late) {
          // Nobody ends it any more: the server went down in the middle. The version from before comes back.
          if (rescued >= 2 || (late && look?.alive === 'yes'))
            return this.fail(id, 'unknown', 'It did not come to an end on the server.');
          rescued += 1;
          begin = Date.now() + BEGIN_MS;
          // When this connection breaks off, the next look tells whether it started.
          await connection.run(startCommand(row.folder, row.job, 'back')).catch(() => undefined);
        }
        await this.wait(this.pollMs);
      }
    } finally {
      connection?.close();
    }
  }

  private note(row: DeploymentRow, look: Look): void {
    const phase = PHASES.find((name) => name === look.phase) ?? row.phase;
    const log = maskSecrets(stripControlChars(look.log), knownSecrets(this.db));
    if (phase !== row.phase || log !== row.log) this.change(row.id, { phase, log });
  }

  private change(id: number, patch: Partial<DeploymentRow>): DeploymentRow | undefined {
    // The project may have been deleted meanwhile.
    const row = this.db.update(deployments).set(patch).where(eq(deployments.id, id)).returning().get();
    if (row) this.emit('change', row.projectId);
    return row;
  }

  private finish(id: number, patch: Partial<DeploymentRow>): void {
    const row = this.change(id, { ...patch, phase: null, finishedAt: new Date() });
    if (row) this.emit('ended', row);
  }

  private fail(id: number, left: NonNullable<Deployment['left']>, error: string): void {
    this.finish(id, { state: 'failed', left, error });
  }

  private wait(ms: number): Promise<void> {
    const { signal } = this.stopping;
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      signal.addEventListener('abort', done, { once: true });
      if (signal.aborted) done();
    });
  }
}

const leftOf = (left: string | null): NonNullable<Deployment['left']> =>
  left === 'untouched' || left === 'restored' || left === 'broken' || left === 'first' ? left : 'unknown';
