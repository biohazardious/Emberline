import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { rmTemp } from '../test-rm.js';
import { auditWorktreeSlop } from './slop-guard.js';

/** Put together here, so that no scanner takes it for one. */
const KEY = ['AKIA', 'Q3EXR7TYUPLKJHGF'].join('');
const SLOP = 'export const x: any = 1;\nconsole.log(x);\n';

describe.each(['main', 'develop'])("auditWorktreeSlop of a run's worktree, off %s", (main) => {
  let root: string;
  let repo: string;
  let run: string;
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@e', ...args]);
  const commitFile = (cwd: string, file: string, content: string) => {
    writeFileSync(path.join(cwd, file), content);
    git(cwd, 'add', '-A');
    git(cwd, 'commit', '-q', '-m', file);
  };
  const audit = () => auditWorktreeSlop({ runId: 'r1', workspacePath: run });
  const files = async () => [...new Set((await audit()).issues.map((i) => i.file))].sort();

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'slop-run-'));
    repo = path.join(root, 'repo');
    run = path.join(root, 'run');
    execFileSync('git', ['init', '-q', '-b', main, repo]);
    commitFile(repo, 'base.ts', 'export const a = 1;\n');
    commitFile(repo, 'old.ts', SLOP);
    git(repo, 'worktree', 'add', '-q', '-b', 'emberline/run', run);
  });
  afterEach(() => rmTemp(root));

  it('reads nothing when the run changed nothing', async () => {
    expect(await audit()).toMatchObject({ passed: true, addedLinesAudited: 0, issues: [] });
  });

  it("reads new files alone, not main's last commit", async () => {
    writeFileSync(path.join(run, 'note.txt'), 'a note\n');
    expect(await files()).toEqual([]);
    writeFileSync(path.join(run, 'new.ts'), SLOP);
    expect(await files()).toEqual(['new.ts']);
  });

  it('is the same once main has moved on', async () => {
    commitFile(repo, 'later.ts', SLOP);
    writeFileSync(path.join(run, 'note.txt'), 'a note\n');
    expect(await files()).toEqual([]);
  });

  it('still reads what the run committed', async () => {
    commitFile(run, 'own.ts', SLOP);
    expect(await files()).toEqual(['own.ts']);
  });

  it('reads a new file with a space in its name, and fails on one too large to read', async () => {
    writeFileSync(path.join(run, 'my file.ts'), SLOP);
    expect(await files()).toEqual(['my file.ts']);
    writeFileSync(path.join(run, 'huge.py'), Buffer.alloc(17 * 1024 * 1024, 'a'));
    await expect(audit()).rejects.toMatchObject({ code: 'diff_unreadable' });
  });

  it('reads files with letters like ş in their names, whatever prefixes the repository asks for', async () => {
    git(repo, 'config', 'diff.noprefix', 'true');
    commitFile(run, 'şifre.ts', SLOP);
    expect(await files()).toEqual(['şifre.ts']);
  });

  it('reads files that .gitattributes calls binary, or that hold a zero byte', async () => {
    commitFile(run, '.gitattributes', '*.ts -diff\n*.py binary\n');
    commitFile(run, 'hidden.ts', SLOP);
    commitFile(run, 'zero.tsx', `\0\n${SLOP}`);
    expect(await files()).toEqual(['hidden.ts', 'zero.tsx']);
  });

  it('finds a secret behind any number of other findings, and names it first', async () => {
    commitFile(run, 'many.ts', SLOP.repeat(60));
    commitFile(run, 'z.ts', `export const x = '${KEY}';\n`);
    const report = await audit();
    expect(report).toMatchObject({ secretGuardPassed: false, secretLeakCount: 1 });
    expect(report.issues[0]).toMatchObject({ category: 'secret_leak', file: 'z.ts' });
  });

  it('looks for secrets in other languages too, but not for made-up ones in their tests', async () => {
    const value = 'q8Zt4Lw9Xc2Vb7Nm5';
    const lines: Record<string, string> = {
      'App.java': `String apiKey = "${value}";`,
      'App.cs': `var ClientSecret = "${value}";`,
      'App.kt': `val authToken = "${value}"`,
      'app.dart': `final secretKey = '${value}';`,
      'config.php': `return ['api_key' => '${value}'];`,
      'AppTest.java': `String apiKey = "${value}";`,
      'app_test.dart': `final secretKey = '${value}';`,
      'local.properties': `key=${KEY}`,
    };
    for (const [file, line] of Object.entries(lines)) writeFileSync(path.join(run, file), `${line}\n`);
    expect(await files()).toEqual([
      'App.cs',
      'App.java',
      'App.kt',
      'app.dart',
      'config.php',
      'local.properties',
    ]);
  });

  it('reads a line as what it is, however much it looks like a part of the diff', async () => {
    commitFile(run, 'a.ts', `++ b/notes.txt\n++${KEY}\n@@ -0,0 +1 @@\nconst k = '${KEY}';\n`);
    expect((await audit()).issues.filter((i) => i.category === 'secret_leak').map((i) => i.line)).toEqual([
      2, 4,
    ]);
  });

  it('reads all commits of the run, not only the last', async () => {
    commitFile(run, 'early.ts', SLOP);
    commitFile(run, 'late.ts', 'export const b = 2;\n');
    expect(await files()).toEqual(['early.ts']);
  });

  it('reads work too large for one answer in parts, and never calls it checked when it could not', async () => {
    const filler = 'value = "a long line that says nothing at all"\n'.repeat(80_000);
    for (const name of ['a', 'b', 'c']) writeFileSync(path.join(run, `${name}.py`), filler);
    commitFile(run, 'z.ts', SLOP);
    const found = (await audit()).issues.filter((i) => i.category !== 'file_bloat');
    expect(new Set(found.map((i) => i.file))).toEqual(new Set(['z.ts']));

    commitFile(run, 'huge.py', filler.repeat(3));
    await expect(audit()).rejects.toMatchObject({ code: 'diff_unreadable' });
  });
});
