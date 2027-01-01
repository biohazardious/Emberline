import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import type * as fsPromises from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  deleteWorkspaceFileEntry,
  listWorkspaceFilesFlat,
  readWorkspaceFileContent,
  readWorkspaceFileRaw,
  searchWorkspaceFiles,
  uploadWorkspaceFiles,
  writeNewWorkspaceFile,
  writeWorkspaceFileContent,
} from './factory/service.js';
import { rmTemp } from './test-rm.js';

/**
 * `before` runs once just before core opens or writes a file by path (where an agent would swap a
 * folder); `opened` once with the next handle core opens.
 */
const race = vi.hoisted(() => ({
  before: null as ((file: string) => void) | null,
  opened: null as ((handle: fsPromises.FileHandle) => void) | null,
}));
vi.mock('node:fs/promises', async (orig) => {
  const actual = await orig<typeof fsPromises>();
  const hook = (file: unknown) => {
    const before = race.before;
    if (before && typeof file === 'string') {
      race.before = null;
      before(file);
    }
  };
  return {
    ...actual,
    open: (async (file, ...rest) => {
      hook(file);
      const handle = await actual.open(file, ...rest);
      const opened = race.opened;
      race.opened = null;
      opened?.(handle);
      return handle;
    }) as typeof actual.open,
    writeFile: ((file, ...rest) => {
      hook(file);
      return actual.writeFile(file, ...rest);
    }) as typeof actual.writeFile,
  };
});

let base: string;
let root: string;
let outside: string;

beforeEach(() => {
  base = mkdtempSync(path.join(tmpdir(), 'ws-files-'));
  root = path.join(base, 'project');
  outside = path.join(base, 'outside');
  mkdirSync(path.join(root, 'src'), { recursive: true });
  mkdirSync(outside);
  writeFileSync(path.join(root, 'src', 'app.ts'), 'export {};\n');
  writeFileSync(path.join(outside, 'secret.txt'), 'top secret');
});

afterEach(() => {
  race.before = null;
  race.opened = null;
  rmTemp(base);
});

describe('workspace file explorer containment', () => {
  it('reads and writes regular files inside the workspace', async () => {
    await writeWorkspaceFileContent(root, 'main', 'src/new/file.ts', 'const a = 1;\n');
    const res = await readWorkspaceFileContent(root, 'main', 'src/new/file.ts');
    expect(res.content).toBe('const a = 1;\n');
  });

  it('refuses to read or download through a symlink that leaves the workspace', async () => {
    symlinkSync(path.join(outside, 'secret.txt'), path.join(root, 'README.md'));
    await expect(readWorkspaceFileContent(root, 'main', 'README.md')).rejects.toThrow(/symlink|outside/i);
    await expect(readWorkspaceFileRaw(root, 'README.md')).rejects.toThrow(/symlink|outside/i);
  });

  it('reads only files, never a pipe that would hold it up', async () => {
    execFileSync('mkfifo', [path.join(root, 'pipe')]);
    await expect(readWorkspaceFileContent(root, 'main', 'pipe')).rejects.toThrow('not a regular file');
    await expect(readWorkspaceFileRaw(root, 'pipe')).rejects.toThrow('not a regular file');
    const { stream, sizeBytes } = await readWorkspaceFileRaw(root, 'src/app.ts');
    expect(Buffer.concat(await stream.toArray()).toString()).toBe('export {};\n');
    expect(sizeBytes).toBe(11);
  });

  it('follows no link that took the place of the whole folder', async () => {
    writeFileSync(path.join(outside, 'app.ts'), 'secret');
    const worktree = path.join(base, '.worktrees', 'project', 'run1');
    mkdirSync(path.dirname(worktree), { recursive: true });
    symlinkSync(outside, worktree);
    rmTemp(root);
    symlinkSync(outside, root);
    for (const place of [root, worktree]) {
      await expect(readWorkspaceFileContent(place, 'main', 'app.ts')).rejects.toThrow('symbolic link');
      await expect(readWorkspaceFileRaw(place, 'app.ts')).rejects.toThrow('symbolic link');
      await expect(writeWorkspaceFileContent(place, 'main', 'app.ts', 'pwned')).rejects.toThrow(
        'symbolic link',
      );
      await expect(
        uploadWorkspaceFiles(place, 'main', [{ path: 'up.bin', dataBase64: 'AAAA' }]),
      ).rejects.toThrow('symbolic link');
      await expect(writeNewWorkspaceFile(place, 'up.bin', Buffer.from('x'))).rejects.toThrow('symbolic link');
      await expect(deleteWorkspaceFileEntry(place, 'app.ts')).rejects.toThrow('symbolic link');
      await expect(listWorkspaceFilesFlat(place)).rejects.toThrow('symbolic link');
    }
    expect(readFileSync(path.join(outside, 'app.ts'), 'utf8')).toBe('secret');
    expect(existsSync(path.join(outside, 'up.bin'))).toBe(false);
  });

  it('refuses to write through a symlinked file or directory', async () => {
    symlinkSync(path.join(outside, 'secret.txt'), path.join(root, 'link.txt'));
    symlinkSync(outside, path.join(root, 'linked-dir'));
    await expect(writeWorkspaceFileContent(root, 'main', 'link.txt', 'pwned')).rejects.toThrow(
      /symlink|outside/i,
    );
    await expect(writeWorkspaceFileContent(root, 'main', 'linked-dir/new.txt', 'pwned')).rejects.toThrow(
      /symlink|outside/i,
    );
    await expect(
      uploadWorkspaceFiles(root, 'main', [{ path: 'linked-dir/up.bin', dataBase64: 'AAAA' }]),
    ).rejects.toThrow(/symlink|outside/i);
    expect(readFileSync(path.join(outside, 'secret.txt'), 'utf8')).toBe('top secret');
    expect(existsSync(path.join(outside, 'new.txt'))).toBe(false);
    expect(existsSync(path.join(outside, 'up.bin'))).toBe(false);
  });

  it('creates a new file once, never over an existing one', async () => {
    await writeNewWorkspaceFile(root, 'drop/new.bin', Buffer.from('hi'));
    expect(readFileSync(path.join(root, 'drop', 'new.bin'), 'utf8')).toBe('hi');
    await expect(writeNewWorkspaceFile(root, 'drop/new.bin', Buffer.from('again'))).rejects.toThrow();
    expect(readFileSync(path.join(root, 'drop', 'new.bin'), 'utf8')).toBe('hi');
  });

  it('a new file is never left outside when its folder is swapped for a link after the check', async () => {
    const drop = path.join(root, 'drop');
    race.before = () => {
      renameSync(drop, path.join(root, 'drop-moved'));
      symlinkSync(outside, drop);
    };
    // The descriptor's check, not the earlier path check (which says "resolves outside").
    await expect(writeNewWorkspaceFile(root, 'drop/new.bin', Buffer.from('pwned'))).rejects.toThrow(
      /new\.bin was created outside its directory$/,
    );
    expect(readdirSync(outside)).toEqual(['secret.txt']);
  });

  it('saving and uploading write nothing outside when the folder is swapped for a link after the check', async () => {
    writeFileSync(path.join(outside, 'app.ts'), 'not yours');
    const src = path.join(root, 'src');
    const swap = () => {
      renameSync(src, path.join(root, 'src-moved'));
      symlinkSync(outside, src);
    };
    race.before = swap;
    await expect(writeWorkspaceFileContent(root, 'main', 'src/app.ts', 'pwned')).rejects.toThrow(/symlink/);
    rmSync(src);
    renameSync(path.join(root, 'src-moved'), src);
    race.before = swap;
    await expect(
      uploadWorkspaceFiles(root, 'main', [{ path: 'src/new.bin', dataBase64: 'AAAA' }]),
    ).rejects.toThrow();
    expect(readdirSync(outside).sort()).toEqual(['app.ts', 'secret.txt']);
    expect(readFileSync(path.join(outside, 'app.ts'), 'utf8')).toBe('not yours');
  });

  it('saves over a file only while it is as the person saw it', async () => {
    const file = path.join(root, 'src', 'app.ts');
    const { version } = await readWorkspaceFileContent(root, 'main', 'src/app.ts');
    writeFileSync(file, 'from an agent, and longer than before\n');
    const save = (content: string, seen?: string) =>
      writeWorkspaceFileContent(root, 'main', 'src/app.ts', content, seen);
    await expect(save('mine\n', version)).rejects.toMatchObject({ statusCode: 409, code: 'file_changed' });
    expect(readFileSync(file, 'utf8')).toBe('from an agent, and longer than before\n');
    const seen = await readWorkspaceFileContent(root, 'main', 'src/app.ts');
    const saved = await save('mine\n', seen.version);
    expect(readFileSync(file, 'utf8')).toBe('mine\n');
    // What it answers goes with the next save.
    await save('mine again\n', saved.version);
    rmSync(path.join(root, 'src'), { recursive: true });
    await expect(save('mine\n', saved.version)).rejects.toMatchObject({ code: 'file_gone' });
    expect(existsSync(path.join(root, 'src'))).toBe(false);
    await save('mine\n');
    expect(readFileSync(file, 'utf8')).toBe('mine\n');
  });

  it('uploads over a file only when told to', async () => {
    const item = (rel: string, text: string) => ({
      path: rel,
      dataBase64: Buffer.from(text).toString('base64'),
    });
    const files = [item('src/new.ts', 'new'), item('src/app.ts', 'other')];
    const read = (rel: string) => readFileSync(path.join(root, rel), 'utf8');
    expect(await uploadWorkspaceFiles(root, 'main', files)).toEqual({
      targetId: 'main',
      uploadedPaths: [],
      conflicts: ['src/app.ts'],
    });
    expect(existsSync(path.join(root, 'src/new.ts'))).toBe(false);
    const both = await uploadWorkspaceFiles(root, 'main', files, 'keep_both');
    expect(both.uploadedPaths).toEqual(['src/new.ts', 'src/app-copy.ts']);
    expect([read('src/app.ts'), read('src/app-copy.ts')]).toEqual(['export {};\n', 'other']);
    const over = await uploadWorkspaceFiles(root, 'main', files, 'replace');
    expect(over.uploadedPaths).toEqual(['src/new.ts', 'src/app.ts']);
    expect(read('src/app.ts')).toBe('other');
  });

  it('saving over a file keeps the file itself and leaves none of its old text', async () => {
    const file = path.join(root, 'src', 'app.ts');
    chmodSync(file, 0o755);
    const before = statSync(file);
    const saved = await writeWorkspaceFileContent(root, 'main', 'src/app.ts', 'é\n');
    expect(saved.sizeBytes).toBe(3);
    expect(readFileSync(file, 'utf8')).toBe('é\n');
    expect(statSync(file)).toMatchObject({ ino: before.ino, mode: before.mode });
  });

  it('saves nothing into a pipe', { timeout: 5_000 }, async () => {
    execFileSync('mkfifo', [path.join(root, 'pipe')]);
    await expect(writeWorkspaceFileContent(root, 'main', 'pipe', 'x')).rejects.toThrow();
  });

  it('a new file whose write fails is not left half-written', async () => {
    race.opened = (handle) => {
      handle.writeFile = () => Promise.reject(new Error('ENOSPC'));
    };
    await expect(writeNewWorkspaceFile(root, 'drop/new.bin', Buffer.from('hi'))).rejects.toThrow('ENOSPC');
    expect(readdirSync(path.join(root, 'drop'))).toEqual([]);
  });

  it('deletes a symlink itself, never its target', async () => {
    symlinkSync(path.join(outside, 'secret.txt'), path.join(root, 'link.txt'));
    await deleteWorkspaceFileEntry(root, 'link.txt');
    expect(existsSync(path.join(root, 'link.txt'))).toBe(false);
    expect(existsSync(path.join(outside, 'secret.txt'))).toBe(true);
  });
});

describe('a text in the files', () => {
  const write = (file: string, content: string | Buffer) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), content);
  };
  const find = async (words: string) =>
    (await searchWorkspaceFiles(root, words)).hits.map((hit) => `${hit.path}:${hit.line}:${hit.column}`);

  it('is found in any case, as it is written and not as a pattern', async () => {
    write('src/b.ts', 'one\r\n  two (Needle)\nneedle needle\n');
    write('notes.md', 'İstanbul a.b axb\n');
    expect(await find('nEEdle')).toEqual(['src/b.ts:2:8', 'src/b.ts:3:1']);
    expect(await find('(needle)')).toEqual(['src/b.ts:2:7']);
    expect(await find('a.b')).toEqual(['notes.md:1:10']);
    expect(await find('nowhere')).toEqual([]);
  });

  it('shows the part of a long line around it', async () => {
    write('long.js', `${'x'.repeat(5_000)}needle${'y'.repeat(5_000)}`);
    const [hit] = (await searchWorkspaceFiles(root, 'needle')).hits;
    expect(hit).toMatchObject({ column: 5_001, length: 6 });
    expect(hit!.text).toHaveLength(200);
    expect(hit!.text.startsWith('…xxxxxxxxxxneedley')).toBe(true);
    expect(hit!.text.slice(hit!.at, hit!.at + hit!.length)).toBe('needle');
  });

  it('leaves out links, other places, hidden folders, and files that are no text or very large', async () => {
    symlinkSync(path.join(outside, 'secret.txt'), path.join(root, 'link.txt'));
    symlinkSync(outside, path.join(root, 'linked'));
    write('node_modules/x/index.js', 'top secret');
    write('.git/config', 'top secret');
    write('data.dat', Buffer.from('\0\0top secret'));
    write('huge.txt', `top secret${' '.repeat(1024 * 1024)}`);
    expect(await find('top secret')).toEqual([]);
    // Swapped for a link after it was listed.
    write('swap.txt', 'nothing');
    race.before = (file) => {
      if (!file.endsWith('swap.txt')) return;
      rmSync(file);
      symlinkSync(path.join(outside, 'secret.txt'), file);
    };
    expect(await find('top secret')).toEqual([]);
  });

  it('says when there is more, and stops when nobody waits', async () => {
    for (let i = 0; i < 15; i++) write(`many/${i}.txt`, 'needle\n'.repeat(30));
    const all = await searchWorkspaceFiles(root, 'needle');
    expect(all.more).toBe(true);
    expect(all.hits).toHaveLength(200);
    expect(all.hits.filter((hit) => hit.path === all.hits[0]!.path)).toHaveLength(20);
    expect(await searchWorkspaceFiles(root, 'needle', () => true)).toEqual({ hits: [], more: true });
  });
});

describe('the explorer lists .emberline/worktree.yml and nothing else under .emberline', () => {
  const paths = async () => (await listWorkspaceFilesFlat(root)).map((e) => `${e.kind}:${e.path}`);

  it('lists the folder and worktree.yml, not the scratch files or a nested .emberline', async () => {
    mkdirSync(path.join(root, '.emberline'));
    writeFileSync(path.join(root, '.emberline', 'worktree.yml'), 'version: 1\n');
    writeFileSync(path.join(root, '.emberline', 'new-tickets.json'), '[]');
    mkdirSync(path.join(root, 'src', '.emberline'));
    writeFileSync(path.join(root, 'src', '.emberline', 'worktree.yml'), 'version: 1\n');
    const listed = await paths();
    expect(listed).toContain('directory:.emberline');
    expect(listed).toContain('file:.emberline/worktree.yml');
    expect(listed.filter((p) => p.includes('.emberline'))).toEqual([
      'directory:.emberline',
      'file:.emberline/worktree.yml',
    ]);
    const entry = (await listWorkspaceFilesFlat(root)).find((e) => e.path === '.emberline/worktree.yml');
    expect(entry).toMatchObject({ name: 'worktree.yml', kind: 'file', sizeBytes: 'version: 1\n'.length });
  });

  it('does not list a symlinked worktree.yml, a symlinked .emberline or a folder without the file', async () => {
    mkdirSync(path.join(root, '.emberline'));
    writeFileSync(path.join(root, '.emberline', 'new-tickets.json'), '[]');
    expect((await paths()).some((p) => p.includes('.emberline'))).toBe(false);
    symlinkSync(path.join(outside, 'secret.txt'), path.join(root, '.emberline', 'worktree.yml'));
    expect((await paths()).some((p) => p.includes('.emberline'))).toBe(false);
    rmSync(path.join(root, '.emberline'), { recursive: true });
    writeFileSync(path.join(outside, 'worktree.yml'), 'version: 1\n');
    symlinkSync(outside, path.join(root, '.emberline'));
    expect((await paths()).some((p) => p.includes('.emberline'))).toBe(false);
  });
});
