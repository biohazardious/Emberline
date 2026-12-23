import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { rmTemp } from '../test-rm.js';
import { auditWorktreeSlop } from './slop-guard.js';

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
});
