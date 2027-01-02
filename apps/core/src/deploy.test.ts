import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import type {
  Deployment,
  DeployPlace,
  DeployServer,
  DeployServerCheck,
  DeployView,
} from '@emberline/protocol';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { writeProjectSettings } from './db/project-settings.js';
import { deployments, deployServers } from './db/schema.js';
import { recordDemoBuild } from './factory/demo-builds.js';
import { tellHowDeploysEnd } from './deploy/notice.js';
import { DeployService } from './deploy/service.js';
import type { NotificationMessage } from './notifications/service.js';
import { forgetUnreadableSecrets, unreadableSecrets } from './secrets/startup.js';
import { type AgentHarness, startAgentHarness, wgit } from './test-agent-harness.js';
import { startSshServer, type TestSshServer } from './test-ssh-server.js';

const TIMEOUT = 20_000;
const LONG = `${'a-long-folder-name/'.repeat(8)}file.txt`;

describe('deploying to a server of the person', { timeout: 40_000 }, () => {
  let h: AgentHarness;
  let ssh: TestSshServer;
  let shop: { id: string; path: string };
  let server: DeployServer;
  let service: DeployService;
  const more: DeployService[] = [];

  const make = () => {
    const made = new DeployService({
      db: h.t.db,
      pollMs: 30,
      limits: { commandSeconds: 3, checkSeconds: 1 },
    });
    more.push(made);
    return made;
  };

  beforeEach(async () => {
    h = await startAgentHarness();
    shop = await h.gitProject('Shop web');
    ssh = await startSshServer();
    service = make();
    server = service.addServer({ name: 'Home', host: '127.0.0.1', port: ssh.port, user: 'me' });
    ssh.authorize(server.publicKey);
  });
  afterEach(async () => {
    for (const made of more.splice(0)) made.stop();
    await ssh.close();
    await h.close();
  });

  const there = (...name: string[]) => path.join(ssh.home, 'shop', ...name);
  const read = (...name: string[]) => readFileSync(there(...name), 'utf8');
  const trust = async () => {
    const { hostKey } = await service.checkServer(server.id);
    const { keyType, key } = hostKey!;
    return service.trustServer(server.id, { keyType, key });
  };
  const place = (command = '', patch: object = {}) =>
    setPlace({ name: 'Live', serverId: server.id, folder: '~/shop', command, checkUrl: null, ...patch });
  /** Changes the place of this name, or adds it. */
  const setPlace = async (
    value: { name: string } & Omit<DeployPlace, 'id' | 'name' | 'auto'> & { auto?: boolean },
  ) => {
    const { places } = await service.view(shop.id);
    const id = places.find((x) => x.name === value.name)?.id ?? null;
    return service.setPlace(shop.id, { id, place: value });
  };
  /** Commits these files (null: removes one) and returns the commit. */
  const commit = (files: Record<string, string | null>, message = 'Change') => {
    for (const [name, text] of Object.entries(files)) {
      const file = path.join(shop.path, name);
      if (text === null) rmSync(file);
      else {
        mkdirSync(path.dirname(file), { recursive: true });
        writeFileSync(file, text);
      }
    }
    wgit(shop.path, 'add', '-A');
    wgit(shop.path, 'commit', '-q', '-m', message);
    return wgit(shop.path, 'rev-parse', 'HEAD').trim();
  };
  const begin = (sha: string, by = service) =>
    by.deploy(shop.id, { commit: sha, serverId: server.id, folder: '~/shop' });
  const over = async (id: number, by = service): Promise<Deployment> => {
    await expect
      .poll(() => by.result(id)?.state, { timeout: TIMEOUT, interval: 30 })
      .toMatch(/^(?:live|failed)$/);
    return by.result(id)!;
  };
  const deploy = async (sha: string) => over((await begin(sha)).id);

  it('signs in only to the server the person trusts', async () => {
    const first = await service.checkServer(server.id);
    expect(first).toMatchObject({ state: 'unknown_host', hostKey: { keyType: 'ssh-ed25519' } });
    expect(first.hostKey!.fingerprint).toMatch(/^SHA256:/);
    expect(ssh.commands).toEqual([]);

    expect(await trust()).toMatchObject({ state: 'ready', hostKey: null });
    expect(service.servers()[0]!.hostKey).toEqual({ fingerprint: first.hostKey!.fingerprint });

    await place();
    const sha = commit({ 'a.txt': 'a' });
    const before = ssh.commands.length;
    await ssh.changeHostKey();
    expect(await service.checkServer(server.id)).toMatchObject({ state: 'changed_host' });
    expect(await deploy(sha)).toMatchObject({ state: 'failed', left: 'untouched', hasLog: false });
    expect(ssh.commands).toHaveLength(before);

    // The person compares it and says yes again.
    expect(await trust()).toMatchObject({ state: 'ready' });
    // Another address may be another machine.
    expect(service.updateServer(server.id, { name: 'Attic' }).hostKey).not.toBeNull();
    expect(service.updateServer(server.id, { host: 'localhost' }).hostKey).toBeNull();
  });

  it('says why it cannot sign in', async () => {
    await trust();
    service.renewKey(server.id);
    expect(await service.checkServer(server.id)).toMatchObject({ state: 'refused' });
    const port = ssh.port;
    await ssh.close();
    expect(await service.checkServer(server.id)).toMatchObject({
      state: 'unreachable',
      detail: `127.0.0.1:${port} could not be reached (ECONNREFUSED).`,
    });
    ssh = await startSshServer();
  });

  it('puts the files of the commit there, runs the command, and keeps what the server has of its own', async () => {
    await trust();
    await place('echo "$EMBERLINE_PROJECT $EMBERLINE_COMMIT" >> started.log\ncat app/run.sh');
    writeFileSync(path.join(shop.path, 'not-committed.txt'), 'x');
    wgit(shop.path, 'config', 'core.excludesFile', '/dev/null');
    writeFileSync(path.join(shop.path, '.git', 'info', 'exclude'), 'not-committed.txt\n');
    mkdirSync(path.join(shop.path, 'app'));
    symlinkSync('app/run.sh', path.join(shop.path, 'run'));
    writeFileSync(path.join(shop.path, 'app', 'run.sh'), 'one');
    chmodSync(path.join(shop.path, 'app', 'run.sh'), 0o755);
    const big = 'x'.repeat(5 * 1024 * 1024);
    const one = commit({
      'gone/later.txt': 'bye',
      'with space & ünïcode $x.txt': 'odd',
      '-dash': 'dash',
      [LONG]: 'long',
      'big.bin': big,
      'empty.txt': '',
    });
    expect(await deploy(one)).toMatchObject({ state: 'live', left: null, error: null, phase: null });
    expect(read('app', 'run.sh')).toBe('one');
    expect(statSync(there('app', 'run.sh')).mode & 0o777).toBe(0o755);
    expect(readlinkSync(there('run'))).toBe('app/run.sh');
    expect(read('with space & ünïcode $x.txt')).toBe('odd');
    expect(read('-dash')).toBe('dash');
    expect(read(LONG)).toBe('long');
    expect(read('big.bin') === big).toBe(true);
    expect(read('empty.txt')).toBe('');
    expect(existsSync(there('not-committed.txt'))).toBe(false);
    expect(read('started.log')).toBe(`shop-web ${one}\n`);

    writeFileSync(there('.env'), 'PASSWORD=x');
    mkdirSync(there('data'));
    writeFileSync(there('data', 'db'), 'rows');
    rmSync(path.join(shop.path, 'run'));
    const two = commit({ 'app/run.sh': 'two', 'gone/later.txt': null, 'run/now-a-folder.txt': 'yes' });
    const done = await deploy(two);
    expect(done).toMatchObject({ state: 'live', hasLog: true });
    expect(service.logOf(shop.id, done.id).text).toContain('two');
    expect(read('app', 'run.sh')).toBe('two');
    expect(existsSync(there('gone'))).toBe(false);
    expect(read('run', 'now-a-folder.txt')).toBe('yes');
    expect(read('.env')).toBe('PASSWORD=x');
    expect(read('data', 'db')).toBe('rows');
    // Nothing of the deploy itself stays but what the next one needs, and only this login reads it.
    await expect
      .poll(() => readdirSync(there('.emberline-deploy')).toSorted())
      .toEqual(['live.command', 'live.commit', 'live.list']);
    expect(statSync(there('.emberline-deploy')).mode & 0o777).toBe(0o700);

    // Back to the first one, although main has moved on.
    const view = await service.view(shop.id);
    expect(view).toMatchObject({
      places: [{ live: { commit: two } }],
      next: { commit: two },
      branch: 'main',
    });
    expect(await deploy(one)).toMatchObject({ state: 'live', commit: one });
    expect(read('gone', 'later.txt')).toBe('bye');
    expect(readlinkSync(there('run'))).toBe('app/run.sh');
  });

  it('says before and after which files Git holds only a reference to, wherever it was started', async () => {
    await trust();
    await place();
    const told: [string, NotificationMessage][] = [];
    tellHowDeploysEnd(h.t.db, service, (_project, occurrence, message) => told.push([occurrence, message]));
    const pointer = `version https://git-lfs.github.com/spec/v1\noid sha256:${'a'.repeat(64)}\nsize 9\n`;
    const files = { 'a.txt': 'a', 'media/film.mp4': pointer };
    commit(files);
    const next = async () => (await service.view(shop.id)).next!;
    // Without Git LFS in the project a file with such words is only that, until it is read for the deploy.
    expect((await next()).missing).toEqual([]);
    const sha = commit({ '.gitattributes': '*.mp4 filter=lfs diff=lfs merge=lfs -text\n' });
    expect(await next()).toMatchObject({ commit: sha, missing: ['media/film.mp4'] });
    const done = await deploy(sha);
    expect(done).toMatchObject({ state: 'live', missing: ['media/film.mp4'] });
    expect(told).toEqual([
      [
        `deployment:${done.id}`,
        expect.objectContaining({
          title: 'Deployed: Shop web',
          body: 'The new version runs on Live (Home), but files are missing there: Git holds only a reference to them.',
        }),
      ],
    ]);
  });

  it('brings the version from before back when the new one does not start', async () => {
    await trust();
    await place('cp version running; test "$(cat version)" != bad');
    await deploy(commit({ version: 'good', 'old.txt': 'old' }));
    writeFileSync(there('old.txt'), 'changed on the server');
    const bad = await deploy(commit({ version: 'bad', 'old.txt': null, 'new.txt': 'new' }));
    expect(bad).toMatchObject({
      state: 'failed',
      left: 'restored',
      error: 'The command failed (exit code 1).',
    });
    expect(read('running')).toBe('good');
    expect(read('old.txt')).toBe('changed on the server');
    expect(existsSync(there('new.txt'))).toBe(false);
    expect((await service.view(shop.id)).places[0]!.live).toMatchObject({ subject: 'Change' });

    // The next one that works takes its place as if nothing had been.
    expect(await deploy(commit({ version: 'better', 'new.txt': null }))).toMatchObject({ state: 'live' });
    expect(read('running')).toBe('better');
    expect(existsSync(there('old.txt'))).toBe(false);
  });

  it('starts the old version with the old command, and says when that fails too', async () => {
    await trust();
    await place('echo old > running');
    await deploy(commit({ version: '1' }));
    await place('echo new > running; exit 3');
    expect(await deploy(commit({ version: '2' }))).toMatchObject({
      left: 'restored',
      error: 'The command failed (exit code 3).',
    });
    expect(read('running')).toBe('old\n');
    expect(read('version')).toBe('1');

    await place('test ! -e broken');
    await deploy(commit({ version: '3' }));
    writeFileSync(there('broken'), '');
    expect(await deploy(commit({ version: '4' }))).toMatchObject({ state: 'failed', left: 'broken' });
    expect(read('version')).toBe('3');
  });

  it('says when nothing was there before, and saves files that it replaces for the first time', async () => {
    await trust();
    await place('exit 1');
    expect(await deploy(commit({ version: '1' }))).toMatchObject({ state: 'failed', left: 'first' });
    rmSync(there(), { recursive: true });
    mkdirSync(there());
    writeFileSync(there('version'), 'by hand');
    await place('test "$(cat version)" != 1');
    expect(await deploy(commit({ 'other.txt': 'x' }))).toMatchObject({ left: 'restored' });
    expect(read('version')).toBe('by hand');
    expect(existsSync(there('other.txt'))).toBe(false);
    expect(await deploy(commit({ version: '2' }))).toMatchObject({ state: 'live' });
    expect(existsSync(there('.emberline-deploy', 'before-first.tar'))).toBe(true);
  });

  it('waits for the address to answer, and stops a command that does not end', async () => {
    await trust();
    await place('', { checkUrl: 'http://127.0.0.1:9/' });
    expect(await deploy(commit({ version: '1' }))).toMatchObject({
      left: 'first',
      error: 'The address did not answer.',
    });
    await place('sleep 60');
    expect(await deploy(commit({ version: '2' }))).toMatchObject({
      state: 'failed',
      error: 'The command took too long and was stopped.',
    });
  });

  it('changes nothing when the files cannot be saved or put there', async () => {
    await trust();
    await place();
    await deploy(commit({ version: '1' }));
    mkdirSync(there('data'));
    writeFileSync(there('data', 'db'), 'rows');
    expect(await deploy(commit({ data: 'a file', version: '2' }))).toMatchObject({
      left: 'untouched',
      error: 'On the server this is a folder, but in the project it is a file: data',
    });
    expect(read('version')).toBe('1');
    expect(read('data', 'db')).toBe('rows');
    writeFileSync(there('blocked'), 'a file');
    const now = commit({ data: null, 'blocked/inside.txt': 'x', version: '3' });
    expect(await deploy(now)).toMatchObject({ left: 'restored' });
    expect(read('version')).toBe('1');
    expect(read('blocked')).toBe('a file');
  });

  it('goes on without the connection and over a restart of Emberline', async () => {
    await trust();
    await place('sleep 1; cp version running');
    const { id } = await begin(commit({ version: '1' }));
    await expect.poll(() => service.result(id)?.phase, { timeout: TIMEOUT, interval: 20 }).toBe('command');
    ssh.drop();
    service.stop();
    const next = make();
    next.start();
    expect(await over(id, next)).toMatchObject({ state: 'live' });
    expect(read('running')).toBe('1');

    // One that was still being sent did not arrive.
    const { projectId, job, serverId, serverName, folder, subject, createdAt } = h.t.db
      .select()
      .from(deployments)
      .get()!;
    const half = h.t.db
      .insert(deployments)
      .values({
        projectId,
        job,
        serverId,
        serverName,
        folder,
        subject,
        createdAt,
        commit: 'a'.repeat(40),
        state: 'sending',
      })
      .returning()
      .get();
    const third = make();
    third.start();
    expect(third.result(half.id)).toMatchObject({ state: 'failed', left: 'untouched' });
  });

  it('goes on when the connection breaks off while the server is told to start', async () => {
    await trust();
    await place('cp version running');
    ssh.dropOn = / go$| 'go'$/;
    const { id } = await begin(commit({ version: '1' }));
    expect(await over(id)).toMatchObject({ state: 'live' });
    expect(ssh.dropOn).toBeNull();
    expect(read('running')).toBe('1');
  });

  it('brings the old version back when the server went down in the middle', async () => {
    await trust();
    await place('cp version running');
    await deploy(commit({ version: '1' }));
    await place('cp version running; sleep 30');
    const { id } = await begin(commit({ version: '2' }));
    await expect.poll(() => existsSync(there('running')) && read('running'), { timeout: TIMEOUT }).toBe('2');
    const [job] = readdirSync(there('.emberline-deploy')).filter((x) => x.startsWith('d-'));
    const [pid] = read('.emberline-deploy', job!, 'owner').split(' ');
    process.kill(Number(pid), 'SIGKILL');
    expect(await over(id)).toMatchObject({
      state: 'failed',
      left: 'restored',
      error: 'The server stopped in the middle of it.',
    });
    expect(read('running')).toBe('1');
    expect(existsSync(there('.emberline-deploy', 'lock'))).toBe(false);
  });

  it('deploys only what the person saw, once at a time', async () => {
    await trust();
    const old = commit({ version: '1' });
    await expect(begin(old)).rejects.toThrow('Choose a server');
    await place('sleep 1');
    const now = commit({ version: '2' });
    await expect(begin(old)).rejects.toThrow('main has changed since you looked');
    await expect(
      service.deploy(shop.id, { commit: now, serverId: server.id, folder: '/srv/other' }),
    ).rejects.toThrow('The place has changed');
    await expect(
      service.deploy(shop.id, { commit: now, serverId: server.id, folder: '~/shop', command: 'sleep 2' }),
    ).rejects.toThrow('The command has changed');
    const { id } = await begin(now);
    await expect(begin(now)).rejects.toThrow('being deployed already');
    await expect(place()).rejects.toThrow('being deployed already');
    expect(() => service.removeServer(server.id)).toThrow('Wait until');
    await over(id);

    const other = await h.gitProject('Other');
    await expect(
      service.setPlace(other.id, {
        id: null,
        place: { name: 'Live', serverId: server.id, folder: '~/shop/', command: '', checkUrl: null },
      }),
    ).rejects.toThrow('This folder belongs to another project: Shop web');
    service.removeServer(server.id);
    expect(await service.view(shop.id)).toMatchObject({
      places: [],
      servers: [],
      elsewhere: [{ id, place: null }],
    });
    expect(service.result(id)).toMatchObject({ serverName: 'Home' });
  });

  it('keeps several places apart, and brings what ran at one of them to another', async () => {
    await trust();
    const spot = { serverId: server.id, command: 'cat version', checkUrl: null };
    // As it was stored before a project could have several.
    writeProjectSettings(h.t.db, shop.id, { deploy: { ...spot, folder: '~/shop' } });
    const [old] = (await service.view(shop.id)).places;
    expect(old).toMatchObject({ name: 'Home', folder: '~/shop' });
    await service.setPlace(shop.id, { id: old!.id, place: { ...spot, name: 'Live', folder: '~/shop' } });
    const add = (name: string, folder: string) =>
      service.setPlace(shop.id, { id: null, place: { ...spot, name, folder } });
    await expect(add('live ', '~/test')).rejects.toThrow('has this name already');
    await expect(add('Test', '~/shop')).rejects.toThrow('uses this folder already');
    await add('Test', '~/test');
    expect(service.servers()).toMatchObject([{ projects: ['Shop web'] }]);

    const to = async (commitId: string, folder: string) =>
      over((await service.deploy(shop.id, { commit: commitId, serverId: server.id, folder })).id);
    const one = commit({ version: '1' });
    expect(await to(one, '~/test')).toMatchObject({ state: 'live', place: 'Test' });
    commit({ version: '2' });
    // Not the newest any more, but it was tried on Test.
    expect(await to(one, '~/shop')).toMatchObject({ state: 'live', place: 'Live' });
    expect(read('version')).toBe('1');
    const view = await service.view(shop.id);
    expect(view.places.map((x) => [x.name, x.live?.commit, x.deployments.length])).toEqual([
      ['Live', one, 1],
      ['Test', one, 1],
    ]);
    expect(view.elsewhere).toEqual([]);

    await service.setPlace(shop.id, { id: view.places[1]!.id, place: null });
    expect(await service.view(shop.id)).toMatchObject({
      places: [{ name: 'Live' }],
      elsewhere: [{ place: null, serverName: 'Home' }],
    });
    await expect(service.setPlace(shop.id, { id: 'gone', place: null })).rejects.toThrow('has changed');
  });

  it('tells what changes between two versions, one line for each task', async () => {
    const first = commit({ 'a.txt': '1' }, 'First');
    commit({ 'a.txt': '2' }, 'feat(SHO-1): begin the basket');
    commit({ 'a.txt': '3' }, 'feat(SHO-1): finish the basket');
    const last = commit({ 'a.txt': '4' }, 'Fix by hand');
    const { added, removed, more } = await service.changes(shop.id, first, last);
    expect(added.map(({ key, title }) => [key, title])).toEqual([
      [null, 'Fix by hand'],
      ['SHO-1', 'feat(SHO-1): finish the basket'],
    ]);
    expect([removed, more]).toEqual([[], false]);
    expect((await service.changes(shop.id, last, first)).removed).toHaveLength(2);
    await expect(service.changes(shop.id, 'HEAD', last)).rejects.toThrow('full commit');
    await expect(service.changes(shop.id, 'f'.repeat(40), last)).rejects.toThrow('cannot be compared');
  });

  it('brings a merged version to the places that take it by themselves, once its checks passed', async () => {
    await trust();
    const spot = { serverId: server.id, checkUrl: null, auto: true };
    await setPlace({ ...spot, name: 'Test', folder: '~/shop', command: 'test ! -e broken' });
    await setPlace({ ...spot, name: 'Live', folder: '~/live', command: '' });
    await setPlace({ ...spot, name: 'Attic', folder: '~/attic', command: '', auto: false });
    const held: unknown[] = [];
    service.on('held', (news) => held.push(news));
    const checked = (sha: string, ok = true) =>
      recordDemoBuild(h.t.db, shop.id, 'main', { commit: sha, builtAt: new Date().toISOString(), ok });
    const places = async () =>
      (await service.view(shop.id)).places.map(({ live, waits }) => [live?.commit ?? null, waits]);
    const settled = (expected: unknown) =>
      expect.poll(places, { timeout: TIMEOUT, interval: 50 }).toEqual(expected);

    const first = commit({ 'a.txt': '1' });
    await service.afterMerge(shop.id);
    expect(await places()).toEqual([
      [null, 'unchecked'],
      [null, 'unchecked'],
      [null, null],
    ]);
    checked(first, false);
    await service.afterMerge(shop.id);
    expect(await places()).toEqual([
      [null, 'checks_failed'],
      [null, 'checks_failed'],
      [null, null],
    ]);
    expect(held).toEqual([{ projectId: shop.id, commit: first, place: 'Test', wait: 'checks_failed' }]);
    checked(first);
    await service.afterMerge(shop.id);
    await settled([
      [first, null],
      [first, null],
      [null, null],
    ]);

    // It fails at the first place, so the second one keeps what it has.
    const broken = commit({ broken: 'x' });
    checked(broken);
    await service.afterMerge(shop.id);
    await settled([
      [first, 'failed'],
      [first, null],
      [null, null],
    ]);
    const fixed = commit({ broken: null });
    checked(fixed);
    await service.afterMerge(shop.id);
    expect(await places()).toEqual([
      [first, 'failed'],
      [first, null],
      [null, null],
    ]);
    // A person's own deploy that goes well lets it go on with the next merge.
    expect(
      await over(
        (await service.deploy(shop.id, { commit: fixed, serverId: server.id, folder: '~/shop' })).id,
      ),
    ).toMatchObject({ state: 'live' });
    await service.afterMerge(shop.id);
    await settled([
      [fixed, null],
      [fixed, null],
      [null, null],
    ]);
  });

  it('refuses folders and names that a shell could read as something else', async () => {
    for (const folder of ['/', '~', 'shop', '/srv/../etc', '/srv/$(id)', "/srv/a'b", '/srv/a\nb', '/a;b'])
      await expect(place('', { folder }), folder).rejects.toThrow();
    for (const checkUrl of ['file:///etc/passwd', 'http://me:pw@host/', 'http://a/ b'])
      await expect(place('', { checkUrl }), checkUrl).rejects.toThrow();
    for (const patch of [{ user: '-oProxy' }, { host: 'a b' }, { host: '-x' }, { port: 0 }])
      expect(() => service.updateServer(server.id, patch)).toThrow();
    await trust();
    await place();
    expect(await deploy(commit({ 'a\\b.txt': 'x' }))).toMatchObject({ left: 'untouched' });
  });

  it('suggests compose when the project has a file for it', async () => {
    commit({ 'readme.md': 'x' });
    expect((await service.view(shop.id)).suggestedCommand).toBe('');
    commit({ 'compose.yaml': 'services: {}' });
    expect((await service.view(shop.id)).suggestedCommand).toBe('docker compose up -d --build');
  });

  it('hides the private key from the API and secrets in what the server printed', async () => {
    const row = h.t.db.select().from(deployServers).get()!;
    const secret = row.privateKey.split('\n')[2]!;
    const list = await h.api('GET', '/api/deploy/servers');
    expect(list.statusCode).toBe(200);
    expect(list.body).toContain(server.publicKey);
    expect(list.body).not.toContain(secret);
    const stored = h.t.db.$client.prepare('select private_key from deploy_servers').pluck().get();
    expect(stored).toMatch(/^enc:v1:/);

    const checked = (await h.api('POST', `/api/deploy/servers/${server.id}/check`)).json<DeployServerCheck>();
    await h.api('POST', `/api/deploy/servers/${server.id}/trust`, {
      keyType: checked.hostKey!.keyType,
      key: checked.hostKey!.key,
    });
    const token = `ghp_${'a1B2'.repeat(9)}`;
    const target = {
      name: 'Live',
      serverId: server.id,
      folder: '~/shop',
      command: `echo ${token}`,
      checkUrl: null,
    };
    const put = await h.api('PUT', `/api/projects/${shop.id}/deploy`, { id: null, place: target });
    expect(put.json<DeployView>()).toMatchObject({ places: [target] });
    const sha = commit({ 'a.txt': 'a' });
    const started = await h.api('POST', `/api/projects/${shop.id}/deployments`, {
      commit: sha,
      serverId: server.id,
      folder: '~/shop',
    });
    expect(started.statusCode, started.body).toBe(200);
    const { id } = started.json<Deployment>();
    expect(await over(id)).toMatchObject({ state: 'live' });
    const log = await h.api('GET', `/api/projects/${shop.id}/deployments/${id}/log`);
    expect(log.json().text).toContain('$ echo');
    expect(log.body).not.toContain(token);
    expect((await h.api('GET', `/api/projects/nope/deployments/${id}/log`)).statusCode).toBe(404);
  });

  it('keeps the server without its key when the key for the secrets is lost', () => {
    const other = Buffer.alloc(32, 7);
    const { $client } = h.t.db;
    expect(unreadableSecrets($client, other)).toContain('key for the server Home');
    forgetUnreadableSecrets($client, other);
    const row = $client.prepare('select name, public_key from deploy_servers').get();
    expect(row).toEqual({ name: 'Home', public_key: '' });
    h.t.db.delete(deployServers).where(eq(deployServers.id, server.id)).run();
  });

  it('leaves no link that points where the files are written', async () => {
    await trust();
    await place();
    const outside = path.join(ssh.home, 'outside.txt');
    writeFileSync(outside, 'mine');
    mkdirSync(there());
    symlinkSync(outside, there('version'));
    await deploy(commit({ version: '1' }));
    expect(readFileSync(outside, 'utf8')).toBe('mine');
    expect(lstatSync(there('version')).isFile()).toBe(true);
  });
});
