import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { FactorySettings, Run } from '@emberline/protocol';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  getSavedCrossCriticResult,
  runCrossProviderCritic,
  selectRivalCriticAgent,
} from './factory/slop-guard.js';
import { inOwnFolder } from './factory/own-folder.js';
import { runStructuredCommand, structuredCommand, withReviewDiff } from './factory/rival-critic.js';
import { rmTemp } from './test-rm.js';

let dir: string;
let repo: string;
const auth = (authenticated: boolean) => ({
  authenticated,
  method: 'oauth_cli' as const,
  label: 'x',
  cliInstalled: true,
  loginCommandHint: 'x',
});
const settings = {
  enabledProviders: ['claude', 'antigravity'],
  providerAuth: {
    claude: auth(true),
    antigravity: auth(true),
    codex: auth(false),
    copilot: auth(false),
    aider: auth(false),
  },
} as unknown as FactorySettings;
const run = (agent: string) => ({ id: `run-${agent}`, agent }) as unknown as Run;

/** A reviewer stand-in printing the JSON envelope Claude Code / agy print in --output-format json. */
function fakeReviewer(name: string, envelope: object | null, exitCode = 0): string {
  const file = path.join(dir, name);
  const out = envelope ? JSON.stringify(envelope).replace(/'/g, `'"'"'`) : '';
  writeFileSync(
    file,
    `#!/bin/sh\nprintf '%s\\n' "$@" > "${dir}/${name}.args"\ncat > "${dir}/${name}.input"\n${out ? `printf '%s' '${out}'\n` : 'echo "not logged in" >&2\n'}exit ${exitCode}\n`,
    { mode: 0o755 },
  );
  return file;
}

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'critic-'));
  repo = path.join(dir, 'repo');
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-C', repo, ...args]);
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  writeFileSync(path.join(repo, 'math.js'), 'export const add = (a, b) => a + b;\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'init');
  git('checkout', '-q', '-b', 'feature');
  writeFileSync(path.join(repo, 'math.js'), 'export const add = (a, b) => a - b;\n');
  writeFileSync(path.join(repo, 'new-file.js'), 'export const answer = 42;\n');
});

afterEach(() => {
  delete process.env.EMBERLINE_AGY_COMMAND;
  delete process.env.EMBERLINE_CLAUDE_COMMAND;
  rmTemp(dir);
});

describe('cross-provider critic', () => {
  it('lets the rival CLI review the diff read-only and uses its verdict', async () => {
    process.env.EMBERLINE_AGY_COMMAND = fakeReviewer('agy', {
      status: 'SUCCESS',
      structured_output: {
        verdict: 'NEEDS_FIX',
        score: 41,
        summary: 'add() now subtracts.',
        issues: [
          {
            severity: 'critical',
            category: 'correctness',
            file: 'math.js:1',
            description: 'add returns a - b',
            fixRecommendation: 'return a + b',
          },
        ],
      },
    });
    const res = await runCrossProviderCritic({
      run: run('claude'),
      workspacePath: repo,
      settings,
      local: null,
    });
    expect(res).toMatchObject({
      reviewerAgent: 'antigravity',
      reviewSource: 'rival',
      verdict: 'NEEDS_FIX',
      score: 41,
    });
    expect(res.issues[0]).toMatchObject({ file: 'math.js:1', severity: 'critical' });
    expect(res.followUpPrompt).toContain('[Cross-Provider Review · ANTIGRAVITY');
    const args = readFileSync(path.join(dir, 'agy.args'), 'utf8').split('\n');
    expect(args.slice(2, 4)).toEqual(['--mode', 'plan']);
    // Refused by a rule, not asked for: agy ends without an answer at the first thing it has to ask.
    expect((JSON.parse(args[1]!) as { permissions: { deny: string[] } }).permissions.deny).toEqual(
      expect.arrayContaining(['command(*)', 'write_file(*)', 'unsandboxed(*)']),
    );
    expect(args[1]).not.toContain('read_file');
    const input = readFileSync(path.join(dir, 'agy.input'), 'utf8');
    expect(input).toContain('-export const add = (a, b) => a + b;');
    expect(input).toContain('+export const add = (a, b) => a - b;');
    expect(input).toContain('new-file.js (new, untracked)');
  });

  it('asks Antigravity again with the prompt as an argument when it answered nothing', async () => {
    const file = path.join(dir, 'agy');
    const answer = { structured_output: { verdict: 'PASS', score: 90, summary: 'Fine.', issues: [] } };
    writeFileSync(
      file,
      `#!/bin/sh\necho "$1" >> "${dir}/tries"\n[ "$1" = -p ] && echo '${JSON.stringify(answer)}'\nexit 0\n`,
      { mode: 0o755 },
    );
    process.env.EMBERLINE_AGY_COMMAND = file;
    const res = await runCrossProviderCritic({
      run: run('claude'),
      workspacePath: repo,
      settings,
      local: null,
    });
    expect(res).toMatchObject({ reviewSource: 'rival', verdict: 'PASS' });
    expect(readFileSync(path.join(dir, 'tries'), 'utf8')).toBe('--settings\n-p\n');
  });

  it('reviews an old Gemini CLI run without throwing, naming its author as it ran', async () => {
    process.env.EMBERLINE_AGY_COMMAND = fakeReviewer('agy', null, 1);
    const res = await runCrossProviderCritic({
      run: run('gemini'),
      workspacePath: repo,
      settings,
      local: null,
    });
    expect(res).toMatchObject({ authorAgent: 'gemini', reviewerAgent: 'antigravity' });
    expect(res.reviewSource).toBe('deterministic');
  });

  it('still reads a saved verdict that Gemini CLI reviewed before it was removed', async () => {
    mkdirSync(path.join(repo, '.emberline'), { recursive: true });
    const saved = {
      runId: 'run-claude',
      authorAgent: 'claude',
      reviewerAgent: 'gemini',
      reviewerModel: 'gemini-pro',
      verdict: 'PASS',
      score: 88,
      summary: 'gemini (gemini-pro) review: fine.',
      issues: [],
      followUpPrompt: null,
      reviewSource: 'rival',
      reviewedAt: '2026-11-01T10:00:00.000Z',
    };
    writeFileSync(path.join(repo, '.emberline', 'cross-critic-run-claude.json'), JSON.stringify(saved));
    expect(await getSavedCrossCriticResult(repo, 'run-claude')).toEqual(saved);
  });

  it('falls back to the deterministic audit and says why when the rival cannot review', async () => {
    process.env.EMBERLINE_AGY_COMMAND = fakeReviewer('agy', null, 1);
    const res = await runCrossProviderCritic({
      run: run('claude'),
      workspacePath: repo,
      settings,
      local: null,
    });
    expect(res.reviewSource).toBe('deterministic');
    expect(res.summary).toMatch(
      /Rival review by antigravity did not run: antigravity exited 1: not logged in/,
    );
    expect(res.reviewFailed).toBe('antigravity exited 1: not logged in');
    // One that was never signed in is not missed.
    const without = {
      ...settings,
      enabledProviders: ['claude', 'antigravity'],
      providerAuth: {},
    } as unknown as FactorySettings;
    const alone = await runCrossProviderCritic({
      run: run('claude'),
      workspacePath: repo,
      settings: without,
      local: null,
    });
    expect(alone).toMatchObject({ reviewerAgent: 'antigravity', reviewSource: 'deterministic' });
    expect(alone.reviewFailed).toBeUndefined();
  });

  it('rejects an answer that does not match the review schema', async () => {
    process.env.EMBERLINE_AGY_COMMAND = fakeReviewer('agy', {
      status: 'SUCCESS',
      structured_output: { verdict: 'MAYBE' },
    });
    const res = await runCrossProviderCritic({
      run: run('claude'),
      workspacePath: repo,
      settings,
      local: null,
    });
    expect(res.reviewSource).toBe('deterministic');
    expect(res.summary).toContain('returned no valid structured review');
  });

  it('uses Claude with reading tools only to review an Antigravity run', async () => {
    process.env.EMBERLINE_CLAUDE_COMMAND = fakeReviewer('claude', {
      type: 'result',
      is_error: false,
      structured_output: { verdict: 'PASS', score: 90, summary: 'Fine.', issues: [] },
    });
    const res = await runCrossProviderCritic({
      run: run('antigravity'),
      workspacePath: repo,
      settings,
      local: null,
    });
    expect(res).toMatchObject({ reviewerAgent: 'claude', reviewSource: 'rival', verdict: 'PASS' });
    expect(readFileSync(path.join(dir, 'claude.args'), 'utf8')).toContain(
      '--permission-mode\ndontAsk\n--tools\nRead,Glob,Grep\n--strict-mcp-config\n--setting-sources\nuser\n',
    );
    expect(readFileSync(path.join(dir, 'claude.input'), 'utf8')).toContain('+export const add');
    expect(readFileSync(path.join(dir, 'claude.args'), 'utf8')).not.toContain('+export const add');
  });
});

describe('a diff that is too long for the prompt', () => {
  const long = Array.from({ length: 9_000 }, (_, i) => `line ${i} ğ`).join('\n');

  it('shows the small files whole, and the whole diff in a file while the review takes', async () => {
    writeFileSync(path.join(repo, 'big.txt'), `${long}\n`);
    execFileSync('git', ['-C', repo, 'add', 'big.txt']);
    let file = '';
    await withReviewDiff(repo, async (diff) => {
      expect(Buffer.byteLength(diff)).toBeLessThan(62_000);
      expect(diff).toContain('+export const add = (a, b) => a - b;');
      expect(diff).toContain('+line 0 ğ');
      expect(diff).toContain('new-file.js (new, untracked)');
      const [, name, at] = /The whole diff is in (\S+):[^]*- big\.txt: line (\d+)\n/.exec(diff)!;
      file = path.join(repo, name!);
      const lines = readFileSync(file, 'utf8').split('\n');
      expect(lines[Number(at) - 1]).toBe('diff --git a/big.txt b/big.txt');
      expect(lines).toContain('+line 8999 ğ');
      expect(lines).toContain('+export const add = (a, b) => a - b;');
    });
    expect(existsSync(file)).toBe(false);
  });

  it('says where it leaves out the rest of a new file', async () => {
    const lines = (count: number) => Array.from({ length: count }, (_, i) => `row ${i + 1}\n`).join('');
    writeFileSync(path.join(repo, 'rows.csv'), lines(201));
    writeFileSync(path.join(repo, 'whole.csv'), lines(200));
    await withReviewDiff(repo, async (diff) => {
      expect(diff).toContain(
        'row 200\n(only its first 200 lines are shown here: read the rest in the file)\n',
      );
      expect(diff).not.toContain('row 201');
      expect(diff.match(/only its first 200 lines/g)).toHaveLength(1);
    });
  });

  it("leaves out Emberline's own files, such as an earlier review", async () => {
    mkdirSync(path.join(repo, '.emberline'));
    writeFileSync(path.join(repo, '.emberline', 'cross-critic-r1.json'), '{}');
    writeFileSync(path.join(repo, '.emberline', 'worktree.yml'), 'setup: []\n');
    await withReviewDiff(repo, async (diff, { files }) => {
      expect(files).toContain('.emberline/worktree.yml');
      expect(files).not.toContain('.emberline/cross-critic-r1.json');
      expect(diff).not.toContain('cross-critic');
    });
  });

  it('writes nothing through a link in place of the folder', async () => {
    writeFileSync(path.join(repo, 'big.txt'), `${long}\n`);
    execFileSync('git', ['-C', repo, 'add', 'big.txt']);
    const elsewhere = path.join(dir, 'elsewhere');
    mkdirSync(elsewhere);
    symlinkSync(elsewhere, path.join(repo, '.emberline'));
    await withReviewDiff(repo, async (diff) => {
      expect(readdirSync(elsewhere)).toEqual([]);
      expect(diff).toContain('Read these files in the repository too, before you judge:\n- big.txt\n');
    });
  });
});

describe('the folder Antigravity reviews in', () => {
  it('holds plain copies of the changed files, without links and settings, and goes again', async () => {
    writeFileSync(path.join(dir, 'secret.txt'), 'SECRET');
    mkdirSync(path.join(dir, 'outside'));
    writeFileSync(path.join(dir, 'outside', 'inner.txt'), 'SECRET');
    symlinkSync(path.join(dir, 'secret.txt'), path.join(repo, 'link.txt'));
    symlinkSync(path.join(dir, 'outside'), path.join(repo, 'linked'));
    for (const file of [
      '.agents/hooks.json',
      'src/.gemini/settings.json',
      'src/AGENTS.md',
      'src/ağaç 1.js',
    ]) {
      mkdirSync(path.join(repo, path.dirname(file)), { recursive: true });
      writeFileSync(path.join(repo, file), '{}\n');
    }
    writeFileSync(path.join(repo, 'big.txt'), 'long line\n'.repeat(9_000));
    execFileSync('git', ['-C', repo, 'add', '-A']);
    const file = path.join(dir, 'agy');
    writeFileSync(
      file,
      `#!/bin/sh\npwd > "${dir}/cwd"\nfind . ! -type d | sort > "${dir}/found"\ncat > "${dir}/input"\necho '{"structured_output":{"verdict":"PASS","score":90,"summary":"Fine.","issues":[]}}'\n`,
      { mode: 0o755 },
    );
    process.env.EMBERLINE_AGY_COMMAND = file;
    const res = await runCrossProviderCritic({
      run: run('claude'),
      workspacePath: repo,
      settings,
      local: null,
    });
    expect(res.reviewSource).toBe('rival');
    const found = readFileSync(path.join(dir, 'found'), 'utf8').trim().split('\n');
    const [diff] = found.filter((f) => f.startsWith('./.'));
    expect(diff).toMatch(/^\.\/\.emberline\/review-[\w-]+\.diff$/);
    expect(found.filter((f) => f !== diff).sort()).toEqual(
      ['./big.txt', './files-in-this-folder.txt', './math.js', './new-file.js', './src/ağaç 1.js'].sort(),
    );
    expect(readFileSync(path.join(dir, 'input'), 'utf8')).toContain(
      `The whole diff is in ${diff!.slice(2)}:`,
    );
    const cwd = readFileSync(path.join(dir, 'cwd'), 'utf8').trim();
    expect(cwd).toMatch(/\/emberline-[\w-]+$/);
    expect(existsSync(cwd)).toBe(false);
  });

  it('copies nothing through a name that leads out, and goes when the work in it fails', async () => {
    writeFileSync(path.join(dir, 'secret.txt'), 'SECRET');
    symlinkSync(dir, path.join(repo, 'up'));
    let folder = '';
    const work = inOwnFolder(
      repo,
      { files: ['../secret.txt', 'up/secret.txt', path.join(dir, 'secret.txt'), 'math.js'] },
      async (at) => {
        folder = at;
        expect(readdirSync(at).sort()).toEqual(['files-in-this-folder.txt', 'math.js']);
        expect(readFileSync(path.join(at, 'files-in-this-folder.txt'), 'utf8')).toBe('math.js\n');
        throw new Error('stopped');
      },
    );
    await expect(work).rejects.toThrow('stopped');
    expect(folder).not.toBe('');
    expect(existsSync(folder)).toBe(false);
  });
});

describe('Antigravity asked once', () => {
  const ask = async (envelope: object, env: Record<string, string> = {}) => {
    process.env.EMBERLINE_AGY_COMMAND = fakeReviewer('agy', envelope);
    const command = structuredCommand('antigravity', 'Look.', 'auto', '{"type":"object"}', undefined, true)!;
    const answer = await runStructuredCommand('antigravity', command, repo, 20_000, env);
    const args = readFileSync(path.join(dir, 'agy.args'), 'utf8').split('\n');
    return { answer, settings: JSON.parse(args[args.indexOf('--settings') + 1]!) as object };
  };

  it('uses the Gemini API key where the route chose it', async () => {
    expect((await ask({ structured_output: {} })).settings).not.toHaveProperty('modelProvider');
    expect((await ask({ structured_output: {} }, { GEMINI_API_KEY: 'k' })).settings).toMatchObject({
      modelProvider: 'gemini',
      permissions: { deny: expect.arrayContaining(['read_file(*)', 'command(*)']) as string[] },
    });
  });

  it('says which refused tool it ended at', async () => {
    const { answer } = await ask({ response: '', denied_actions: [{ action: 'x', display_name: 'Bash' }] });
    expect(answer).toMatchObject({ ok: false, reason: expect.stringMatching(/refused here \(Bash\)/) });
  });
});

describe('rival critic choice', () => {
  it('skips a provider whose sign-in carries a warning unless it has an API key', () => {
    const warned = {
      enabledProviders: ['claude'],
      providerAuth: {
        ...settings.providerAuth,
        antigravity: auth(false),
        codex: { ...auth(true), warning: 'The login may have expired' },
      },
    } as unknown as FactorySettings;
    expect(selectRivalCriticAgent('claude', warned).reviewerAgent).toBe('claude');
    expect(
      selectRivalCriticAgent('claude', { ...warned, enabledProviders: ['claude', 'codex'] }).reviewerAgent,
    ).toBe('claude');
    expect(selectRivalCriticAgent('claude', { ...warned, openaiKeyConfigured: true }).reviewerAgent).toBe(
      'codex',
    );
  });

  it('picks a rival for an old Gemini CLI run, never Gemini itself', () => {
    expect(selectRivalCriticAgent('gemini', settings).reviewerAgent).toBe('antigravity');
    const alone = {
      ...settings,
      enabledProviders: ['aider'],
      providerAuth: {},
    } as unknown as FactorySettings;
    expect(selectRivalCriticAgent('gemini', alone).reviewerAgent).toBe('claude');
  });
});

describe('slop / secret audit scope', () => {
  it('finds a secret committed earlier on the branch, not only in the last commit (B18)', async () => {
    const { auditWorktreeSlop } = await import('./factory/slop-guard.js');
    const git = (...args: string[]) =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-C', repo, ...args]);
    writeFileSync(
      path.join(repo, 'config.js'),
      'export const api_key = "abcdefghijklmnopqrstuvwxyz123456";\n',
    );
    git('add', '-A');
    git('commit', '-q', '-m', 'add config');
    writeFileSync(path.join(repo, 'feature.js'), 'export const feature = () => 1;\n');
    rmSync(path.join(repo, 'new-file.js'));
    git('add', '-A');
    git('commit', '-q', '-m', 'add feature');
    const report = await auditWorktreeSlop({ runId: 'b18', workspacePath: repo });
    expect(report.secretGuardPassed).toBe(false);
  });
});
