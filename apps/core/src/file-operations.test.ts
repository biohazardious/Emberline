import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { WorkspaceFileOperation } from '@emberline/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { projects } from './db/schema.js';
import { COPY_LIMITS, FileOperations, TRASH_DIR_NAME, TRASH_KEPT_MS } from './factory/file-operations.js';
import { writeWorkspaceFileContent } from './factory/files.js';
import { rmTemp } from './test-rm.js';
import { authHeaders, createTestApp, setupAndLogin } from './test-utils.js';

let base: string;
let root: string;
let files: FileOperations;
const limits = { ...COPY_LIMITS };

const target = () => ({ projectId: 'p1', targetId: 'main', workspacePath: root });
const run = (operation: WorkspaceFileOperation) => files.apply(target(), operation);
const undo = (undoId: string | null) => files.undo(target(), undoId ?? 'none');
const write = (rel: string, text = rel) => {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  writeFileSync(path.join(root, rel), text);
};
const read = (rel: string) => readFileSync(path.join(root, rel), 'utf8');
const there = (rel: string) => existsSync(path.join(root, rel));
/** Every file of the project with its text. */
const all = (dir = root): Record<string, string> =>
  Object.assign(
    {},
    ...readdirSync(dir, { withFileTypes: true }).map((e) => {
      const abs = path.join(dir, e.name);
      return e.isDirectory() ? all(abs) : { [path.relative(root, abs)]: readFileSync(abs, 'utf8') };
    }),
  ) as Record<string, string>;

beforeEach(() => {
  base = mkdtempSync(path.join(tmpdir(), 'file-ops-'));
  root = path.join(base, 'project');
  mkdirSync(path.join(root, '.git'), { recursive: true });
  writeFileSync(path.join(root, '.git', 'config'), 'git');
  write('a.md');
  write('src/a.md');
  write('src/lib/b.ts');
  files = new FileOperations(base);
});
afterEach(() => {
  Object.assign(COPY_LIMITS, limits);
  rmTemp(base);
});

describe('file operations', () => {
  it('deletes files and whole folders at once, and brings them back', async () => {
    const before = all();
    const res = await run({ action: 'delete', paths: ['src', 'src/a.md', 'a.md'] });
    expect(res.changes).toEqual([
      { from: 'src', to: null },
      { from: 'a.md', to: null },
    ]);
    expect(readdirSync(root)).toEqual(['.git']);
    const back = await undo(res.undoId);
    expect(back).toMatchObject({ left: [], undoId: null });
    expect(all()).toEqual(before);
    await expect(undo(res.undoId)).rejects.toThrow('This change can no longer be undone');
  });

  it('an undo leaves what took the place meanwhile, and can be tried again', async () => {
    const res = await run({ action: 'delete', paths: ['a.md', 'src/a.md'] });
    write('a.md', 'by an agent');
    const back = await undo(res.undoId);
    expect(back).toMatchObject({ left: ['a.md'], undoId: res.undoId });
    expect(read('a.md')).toBe('by an agent');
    expect(read('src/a.md')).toBe('src/a.md');
    await run({ action: 'rename', path: 'a.md', name: 'theirs.md' });
    expect(await undo(res.undoId)).toMatchObject({ left: [], undoId: null });
    expect(read('a.md')).toBe('a.md');
  });

  it('moves into a new folder; the undo takes the folder away, unless something came into it', async () => {
    const before = all();
    const res = await run({ action: 'move', paths: ['a.md', 'src/lib'], to: 'docs/new' });
    expect(all()).toMatchObject({ 'docs/new/a.md': 'a.md', 'docs/new/lib/b.ts': 'src/lib/b.ts' });
    await undo(res.undoId);
    expect(all()).toEqual(before);
    expect(there('docs')).toBe(false);

    const again = await run({ action: 'move', paths: ['a.md'], to: 'docs' });
    write('docs/other.md');
    await undo(again.undoId);
    expect(readdirSync(path.join(root, 'docs'))).toEqual(['other.md']);
  });

  it('changes nothing while a name is taken, then replaces, keeps both or skips as asked', async () => {
    const before = all();
    const move = { action: 'move' as const, paths: ['src/a.md', 'src/lib'], to: '' };
    expect(await run(move)).toMatchObject({ conflicts: ['a.md'], changes: [], undoId: null });
    expect(all()).toEqual(before);

    const both = await run({ ...move, onConflict: 'keep_both' });
    expect(all()).toMatchObject({ 'a.md': 'a.md', 'a-copy.md': 'src/a.md', 'lib/b.ts': 'src/lib/b.ts' });
    await undo(both.undoId);

    const skipped = await run({ ...move, onConflict: 'skip' });
    expect(all()).toMatchObject({ 'a.md': 'a.md', 'src/a.md': 'src/a.md', 'lib/b.ts': 'src/lib/b.ts' });
    await undo(skipped.undoId);

    const replaced = await run({ ...move, onConflict: 'replace' });
    expect(read('a.md')).toBe('src/a.md');
    expect(there('src/a.md')).toBe(false);
    await undo(replaced.undoId);
    expect(all()).toEqual(before);
  });

  it('never lets two selected things of one name replace each other', async () => {
    write('one/x.md');
    write('two/x.md');
    const copy = { action: 'copy' as const, paths: ['one/x.md', 'two/x.md'], to: 'out' };
    expect((await run(copy)).conflicts).toEqual(['out/x.md']);
    await run({ ...copy, onConflict: 'replace' });
    expect(all()).toMatchObject({ 'out/x.md': 'one/x.md', 'out/x-copy.md': 'two/x.md' });
  });

  it('copies a folder with its modes and links as they are, without git data or special files', async () => {
    write('src/run.sh');
    chmodSync(path.join(root, 'src/run.sh'), 0o755);
    symlinkSync('/etc/passwd', path.join(root, 'src/link'));
    mkdirSync(path.join(root, 'src/sub/.git'), { recursive: true });
    writeFileSync(path.join(root, 'src/sub/.git/HEAD'), 'x');
    const res = await run({ action: 'copy', paths: ['src'], to: '' });
    expect(res.changes).toEqual([{ from: null, to: 'src-copy' }]);
    expect(statSync(path.join(root, 'src-copy/run.sh')).mode & 0o777).toBe(0o755);
    expect(lstatSync(path.join(root, 'src-copy/link')).isSymbolicLink()).toBe(true);
    expect(there('src-copy/sub')).toBe(true);
    expect(there('src-copy/sub/.git')).toBe(false);
    await undo(res.undoId);
    expect(there('src-copy')).toBe(false);
    expect(there('src/run.sh')).toBe(true);
  });

  it('duplicates under the next free name; an undo leaves a copy that was edited', async () => {
    const res = await run({ action: 'copy', paths: ['a.md'], to: '' });
    await run({ action: 'copy', paths: ['a.md'], to: '' });
    expect(Object.keys(all())).toEqual(expect.arrayContaining(['a-copy.md', 'a-copy-2.md']));
    write('a-copy.md', 'edited since');
    expect(await undo(res.undoId)).toMatchObject({ left: ['a-copy.md'] });
    expect(read('a-copy.md')).toBe('edited since');
    const each = await run({ action: 'copy', paths: ['src/a.md', 'src/lib/b.ts'], to: null });
    expect(each.changes.map((c) => c.to)).toEqual(['src/a-copy.md', 'src/lib/b-copy.ts']);
  });

  it('an undo leaves a copied folder that something was changed in since', async () => {
    const { undoId } = await run({ action: 'copy', paths: ['src'], to: 'docs' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    write('docs/src/lib/new.ts');
    expect(await undo(undoId)).toMatchObject({ changes: [], left: ['docs/src'], undoId });
    expect(there('docs/src/lib/new.ts')).toBe(true);

    const untouched = await run({ action: 'copy', paths: ['src'], to: null });
    expect(await undo(untouched.undoId)).toMatchObject({ left: [], undoId: null });
    expect(there('src-copy')).toBe(false);
  });

  it('takes back what it did when it fails halfway, a half copy included', async () => {
    write('src/big.bin', 'x'.repeat(100));
    const before = all();
    COPY_LIMITS.bytes = 50;
    await expect(
      run({ action: 'copy', paths: ['src/a.md', 'src/big.bin'], to: '', onConflict: 'replace' }),
    ).rejects.toThrow('too much to copy');
    expect(all()).toEqual(before);
  });

  it('creates files and folders, never over something', async () => {
    const res = await run({ action: 'create', kind: 'file', path: 'docs/new.md' });
    expect(read('docs/new.md')).toBe('');
    await expect(run({ action: 'create', kind: 'file', path: 'a.md' })).rejects.toThrow('already there');
    await expect(run({ action: 'create', kind: 'directory', path: 'src' })).rejects.toThrow('already there');
    expect(read('a.md')).toBe('a.md');
    await undo(res.undoId);
    expect(there('docs')).toBe(false);
  });

  it('renames, but not over something or into another folder', async () => {
    await run({ action: 'rename', path: 'src/lib', name: 'core' });
    expect(there('src/core/b.ts')).toBe(true);
    await expect(run({ action: 'rename', path: 'src/core', name: 'a.md' })).rejects.toThrow('already there');
    await expect(run({ action: 'rename', path: 'a.md', name: '../b.md' })).rejects.toThrow('slash');
  });

  it('refuses a folder into itself, one replaced by its own content, and what is gone', async () => {
    write('src/src/c.md');
    const before = all();
    const refused: [WorkspaceFileOperation, string][] = [
      [{ action: 'move', paths: ['src'], to: 'src/lib' }, 'into itself'],
      [{ action: 'move', paths: ['src/src'], to: '', onConflict: 'replace' }, 'something inside it'],
      [{ action: 'move', paths: ['a.md'], to: '' }, 'already in this folder'],
      [{ action: 'move', paths: ['src/lib'], to: 'a.md' }, 'not a folder'],
      [{ action: 'delete', paths: ['src', 'gone.md'] }, 'gone.md is not there any more'],
    ];
    for (const [operation, message] of refused) {
      await expect(run(operation), message).rejects.toThrow(message);
      expect(all(), message).toEqual(before);
    }
  });

  it('stays inside the project and away from git and .emberline, also through links', async () => {
    const outside = path.join(base, 'outside');
    mkdirSync(outside);
    writeFileSync(path.join(outside, 'secret.txt'), 'secret');
    symlinkSync(outside, path.join(root, 'out'));
    symlinkSync('.git', path.join(root, 'alias'));
    mkdirSync(path.join(root, '.emberline'));
    writeFileSync(path.join(root, '.emberline', 'worktree.yml'), 'version: 1');
    for (const rel of [
      '../outside/secret.txt',
      'out/secret.txt',
      '.git',
      '.git/config',
      'src/../.git/config',
      './.GIT/config',
      'alias/config',
      '.emberline',
      '.emberline/worktree.yml',
      '/',
    ]) {
      const operations: WorkspaceFileOperation[] = [
        { action: 'delete', paths: [rel] },
        { action: 'rename', path: rel, name: 'x' },
        { action: 'copy', paths: [rel], to: 'src' },
        { action: 'move', paths: [rel], to: 'src' },
        { action: 'create', kind: 'file', path: `${rel}/new` },
        ...(rel === '/' ? [] : [{ action: 'move' as const, paths: ['a.md'], to: rel }]),
      ];
      for (const operation of operations.slice(0, rel === '/' ? 4 : 6))
        await expect(run(operation), `${operation.action} ${rel}`).rejects.toThrow();
    }
    await expect(run({ action: 'rename', path: 'a.md', name: '.git' })).rejects.toThrow('.git');
    expect(readdirSync(outside)).toEqual(['secret.txt']);
    expect(read('.git/config')).toBe('git');
    expect(read('a.md')).toBe('a.md');
    // The editor's save keeps away from git too, also behind a link inside the project.
    for (const rel of ['.git/config', 'alias/config'])
      await expect(writeWorkspaceFileContent(root, 'main', rel, 'x'), rel).rejects.toThrow('.git');
    // A link itself can go; what it leads to stays.
    await run({ action: 'delete', paths: ['out'] });
    expect(readdirSync(outside)).toEqual(['secret.txt']);
  });

  it('works on nothing when the workspace was swapped for a link', async () => {
    const link = path.join(base, 'linked');
    symlinkSync(root, link);
    await expect(
      files.apply({ ...target(), workspacePath: link }, { action: 'delete', paths: ['a.md'] }),
    ).rejects.toThrow('symbolic link');
    expect(there('a.md')).toBe(true);
  });

  it('keeps deleted files for a day, and drops them with their project', async () => {
    const trash = path.join(base, TRASH_DIR_NAME);
    const { undoId } = await run({ action: 'delete', paths: ['a.md'] });
    await files.sweep(Date.now() + TRASH_KEPT_MS - 60_000);
    expect(readdirSync(path.join(trash, 'p1'))).toEqual([undoId]);
    await files.sweep(Date.now() + TRASH_KEPT_MS + 60_000);
    expect(readdirSync(trash)).toEqual([]);
    await expect(undo(undoId)).rejects.toThrow('no longer');
    await run({ action: 'delete', paths: ['src'] });
    await files.removeProject('p1');
    expect(readdirSync(trash)).toEqual([]);
  });

  it('empties the trash on its own, at the start and then every hour', async () => {
    const old = path.join(base, TRASH_DIR_NAME, 'p1', `${Date.now() - TRASH_KEPT_MS - 60_000}-x`);
    mkdirSync(old, { recursive: true });
    writeFileSync(path.join(old, '0'), 'secret');
    files.start();
    try {
      await vi.waitFor(() => expect(existsSync(old)).toBe(false));
    } finally {
      files.stop();
    }
  });

  it('goes through the API, and one project cannot undo the change of another', async () => {
    const t = await createTestApp();
    try {
      const headers = authHeaders(await setupAndLogin(t.app));
      for (const id of ['p1', 'p2']) {
        const dir = path.join(t.config.workspacesDir, id);
        mkdirSync(dir, { recursive: true });
        writeFileSync(path.join(dir, 'x.txt'), id);
        t.db.insert(projects).values({ id, name: id, slug: id, path: dir, createdAt: new Date() }).run();
      }
      const post = (id: string, url: string, payload: object) =>
        t.app.inject({ method: 'POST', url: `/api/projects/${id}/files/${url}`, payload, headers });
      const gone = await post('p1', 'operations', { operation: { action: 'delete', paths: ['x.txt'] } });
      expect(gone.statusCode).toBe(200);
      const file = path.join(t.config.workspacesDir, 'p1', 'x.txt');
      expect(existsSync(file)).toBe(false);
      const { undoId } = gone.json<{ undoId: string }>();
      expect((await post('p2', 'operations/undo', { undoId })).statusCode).toBe(404);
      expect((await post('p1', 'operations/undo', { undoId })).statusCode).toBe(200);
      expect(readFileSync(file, 'utf8')).toBe('p1');
      expect(
        (await post('p1', 'operations', { operation: { action: 'delete', paths: [] } })).statusCode,
      ).toBe(400);
    } finally {
      await t.close();
    }
  });
});
