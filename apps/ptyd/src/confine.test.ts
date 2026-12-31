import {
  chmodSync,
  chownSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PtydClient } from './client.js';
import { confineOptions, probeConfine, probePrograms } from './confine.js';
import { lookupUid } from './drop.js';
import { PtydServer } from './server.js';

const isRoot = process.getuid?.() === 0;

describe('confineOptions', () => {
  it('allows what is beside the workspaces folder, and in it only what is named', () => {
    const dir = mkdtempSync('/tmp/confine-');
    try {
      for (const name of ['work/a', 'work/b', 'beside']) mkdirSync(path.join(dir, name), { recursive: true });
      symlinkSync(path.join(dir, 'work'), path.join(dir, 'link'));
      const options = confineOptions({
        root: path.join(dir, 'work'),
        write: [path.join(dir, 'work/a')],
        read: [path.join(dir, 'work/c:d')],
      });
      const rules = options.filter((o) => o.startsWith('path-beneath:'));
      const rightsOf = (folder: string) => rules.find((r) => r.endsWith(`:${folder}`))?.split(':')[1];
      expect(options.slice(0, 3)).toEqual(['--no-new-privs', '--landlock-access', 'fs']);
      expect(rightsOf(path.join(dir, 'beside'))).toContain('write-file');
      expect(rightsOf('/usr')).toContain('write-file');
      expect(rightsOf(path.join(dir, 'work/a'))).toContain('write-file');
      expect(rightsOf(path.join(dir, 'work/c:d'))).toBe('execute,read-file,read-dir');
      // A rule on a folder above the workspaces, on them, or on a link to them would allow everything.
      for (const folder of [
        '/',
        '/tmp',
        dir,
        path.join(dir, 'work'),
        path.join(dir, 'work/b'),
        path.join(dir, 'link'),
      ])
        expect(rightsOf(folder), folder).toBeUndefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('a closed folder', () => {
  it('leaves everything around it open, and in it only what is named', () => {
    const dir = mkdtempSync('/tmp/confine-');
    const at = (name: string) => path.join(dir, name);
    try {
      for (const name of ['work', 'tools/bin', 'tools/signins/own', 'tools/signins/other', 'beside'])
        mkdirSync(at(name), { recursive: true });
      const options = confineOptions({
        root: at('work'),
        write: [at('tools/signins/own')],
        read: [],
        closed: [at('tools/signins')],
      });
      const folders = options.filter((o) => o.startsWith('path-beneath:')).map((o) => o.split(':')[2]!);
      expect(folders.filter((f) => f.startsWith(dir)).sort()).toEqual(
        ['beside', 'tools/bin', 'tools/signins/own'].map(at),
      );
      expect(folders).toContain('/usr');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('a command that may run only the programs it names', () => {
  it.skipIf(!probePrograms())('runs those, and nothing that it is made to start', async () => {
    const dir = mkdtempSync('/tmp/programs-');
    const server = new PtydServer({ socketPath: path.join(dir, 'ptyd.sock'), mode: 'ops' });
    await server.listen();
    const client = await PtydClient.connect(path.join(dir, 'ptyd.sock'));
    try {
      const repo = path.join(dir, 'repo');
      const git = (args: string[], programs?: string[]) =>
        client.exec({
          file: '/usr/bin/git',
          args: ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-C', repo, ...args],
          cwd: '/',
          ...(programs ? { programs } : {}),
        });
      const own = ['/usr/bin/git', '/usr/lib/git-core'];
      mkdirSync(repo);
      expect(await git(['init', '-q'], own)).toMatchObject({ exitCode: 0 });
      writeFileSync(path.join(repo, 'a'), 'a');
      expect(await git(['add', '-A'], own)).toMatchObject({ exitCode: 0 });
      expect(await git(['commit', '-qm', 'one'], own)).toMatchObject({ exitCode: 0 });
      expect(await git(['gc', '--quiet'], own)).toMatchObject({ exitCode: 0 });

      // As an agent could set it right after Emberline looked.
      const ran = path.join(dir, 'ran');
      await git(['config', 'filter.x.clean', `touch ${ran}; cat`]);
      writeFileSync(path.join(repo, '.gitattributes'), 'a filter=x\n');
      writeFileSync(path.join(repo, 'a'), 'b');
      const refused = await git(['add', 'a'], own);
      expect(refused.stderr).toContain('Permission denied');
      expect(existsSync(ran)).toBe(false);
      writeFileSync(path.join(repo, 'a'), 'c');
      await git(['add', 'a']);
      expect(existsSync(ran)).toBe(true);
    } finally {
      client.close();
      await server.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// Changing user takes root (CI's check stage runs the tests as root); the kernel must have Landlock.
describe.skipIf(!isRoot)('a confined session', () => {
  let dir: string;
  let server: PtydServer;
  let client: PtydClient;
  const at = (name: string) => path.join(dir, name);

  async function start(options: { probeConfine?: () => boolean } = {}) {
    server = new PtydServer({ socketPath: at('ptyd.sock'), mode: 'runner', dropTo: 'node', ...options });
    await server.listen();
    client = await PtydClient.connect(at('ptyd.sock'));
  }
  beforeEach(() => {
    // Not in /tmp: folders of other tests come and go there while a session starts.
    dir = mkdtempSync('/confined-');
    chmodSync(dir, 0o755);
    for (const name of ['work', 'work/own', 'work/other', 'work/shared', 'beside']) {
      mkdirSync(at(name));
      writeFileSync(at(`${name}/file`), name);
      for (const p of [at(name), at(`${name}/file`)]) chownSync(p, lookupUid('node')!, -1);
    }
  });
  afterEach(async () => {
    client.close();
    await server.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const run = (script: string) =>
    client.exec({
      file: '/bin/sh',
      args: ['-c', script],
      cwd: at('work/own'),
      confine: { root: at('work'), write: [at('work/own')], read: [at('work/shared')] },
    });

  it.skipIf(!probeConfine('node'))(
    'changes its own project, reads a shared one, and opens no other',
    async () => {
      await start();
      expect(await client.hello()).toMatchObject({ confines: true });
      const own = await run(
        'echo new > file && mkdir d && mv file d/file && cat d/file ../shared/file && echo x > ../../beside/file',
      );
      expect(own).toMatchObject({ exitCode: 0, stdout: 'new\nwork/shared' });
      for (const refused of [
        'cat ../other/file',
        'ls ../other',
        'ls ..',
        'echo x > ../other/file',
        'rm ../other/file',
        'mv ../other/file .',
        'ln ../other/file linked',
        'ln -s ../other/file link && cat link',
        'mkdir ../new',
        'echo x > ../shared/file',
        // What it starts is confined too, and cannot take it off.
        'setsid sh -c "cat ../other/file"',
        `/usr/bin/setpriv --no-new-privs --landlock-access fs --landlock-rule path-beneath:read-file,read-dir,execute:/ cat ${at('work/other/file')}`,
      ])
        expect((await run(refused)).exitCode, refused).not.toBe(0);
      expect(readFileSync(at('work/other/file'), 'utf8')).toBe('work/other');
      expect(readFileSync(at('work/shared/file'), 'utf8')).toBe('work/shared');
    },
  );

  it.skipIf(!probeConfine('node'))(
    'changes nothing in a folder to read but what is named in it',
    async () => {
      await start();
      mkdirSync(at('work/own/kept'));
      chownSync(at('work/own/kept'), lookupUid('node')!, -1);
      const plan = (script: string) =>
        client.exec({
          file: '/bin/sh',
          args: ['-c', script],
          cwd: at('work/own'),
          confine: { root: at('work'), write: [at('work/own/kept')], read: [at('work/own')] },
        });
      expect(await plan('cat file && echo x > kept/state')).toMatchObject({
        exitCode: 0,
        stdout: 'work/own',
      });
      for (const refused of ['echo x > file', 'echo x > new', 'rm file', 'mv file kept/file', 'mkdir d'])
        expect((await plan(refused)).exitCode, refused).not.toBe(0);
      expect(readFileSync(at('work/own/file'), 'utf8')).toBe('work/own');
    },
  );

  it.skipIf(!probeConfine('node'))("opens an agent's own sign-in and no other", async () => {
    for (const name of ['tools', 'tools/bin', 'tools/signins', 'tools/signins/own', 'tools/signins/other']) {
      mkdirSync(at(name));
      writeFileSync(at(`${name}/file`), name);
      for (const p of [at(name), at(`${name}/file`)]) chownSync(p, lookupUid('node')!, -1);
    }
    await start();
    const as = (write: string[], script: string) =>
      client.exec({
        file: '/bin/sh',
        args: ['-c', `cd ../../tools; ${script}`],
        cwd: at('work/own'),
        confine: {
          root: at('work'),
          write: [at('work/own'), ...write],
          read: [],
          closed: [at('tools/signins')],
        },
      });
    const own = [at('tools/signins/own')];
    const works = 'echo x > signins/own/new && mv signins/own/new signins/own/file && cat bin/file';
    expect(await as(own, works)).toMatchObject({ exitCode: 0, stdout: 'tools/bin' });
    for (const refused of [
      'cat signins/other/file',
      'ls signins/other',
      'ls signins',
      'echo x > signins/other/file',
      'mv signins/other/file signins/own/',
      'mkdir signins/planted',
      'mv signins elsewhere',
    ])
      expect((await as(own, refused)).exitCode, refused).not.toBe(0);
    expect((await as([], 'cat signins/own/file')).exitCode).not.toBe(0);
    expect(readFileSync(at('tools/signins/other/file'), 'utf8')).toBe('tools/signins/other');
  });

  it.skipIf(!probeConfine('node'))('confines a terminal as it does a command', async () => {
    await start();
    const { id } = await client.spawn({
      file: '/bin/sh',
      args: ['-c', 'cat ../other/file; echo "status $?"; sleep 5'],
      cwd: at('work/own'),
      confine: { root: at('work'), write: [at('work/own')], read: [] },
    });
    await expect.poll(async () => (await client.snapshot(id)).data).toContain('status 1');
    expect((await client.snapshot(id)).data).toContain('Permission denied');
  });

  it('starts it all the same where the kernel cannot, and says so', async () => {
    await start({ probeConfine: () => false });
    expect(await client.hello()).toMatchObject({ confines: false });
    expect(await run('cat ../other/file')).toMatchObject({ exitCode: 0, stdout: 'work/other' });
  });
});
