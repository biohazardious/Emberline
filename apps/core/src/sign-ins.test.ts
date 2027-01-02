import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hasClaudeTokens, hasCopilotLogin } from './factory/settings.js';
import { confineForProjects } from './project-confine.js';
import { SessionLogs } from './runs/timeline.js';
import { readTranscriptUsage } from './runs/transcript-usage.js';
import { homeOf, sessionLog, signInAccess, signInFor } from './sign-ins.js';
import { createTestApp, type TestApp } from './test-utils.js';
import { claudeUsageTelemetry } from './usage/claude-usage.js';
import { RunTurns } from './usage/run-turns.js';

let dir: string;
let home: string;
const at = (...parts: string[]) => path.join(dir, 'tools/signins', ...parts);
const put = (file: string, text: string) => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
  return file;
};
const answer = (id: string, model = 'claude-opus-5') =>
  `${JSON.stringify({
    type: 'assistant',
    timestamp: new Date().toISOString(),
    message: { id, model, content: [], usage: { input_tokens: 90, output_tokens: 10 } },
  })}\n`;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'signins-'));
  home = path.join(dir, 'home');
  mkdirSync(home);
  vi.stubEnv('EMBERLINE_TOOLS_DIR', path.join(dir, 'tools'));
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});
const separate = () => {
  for (const keeper of ['claude', 'codex', 'copilot', 'antigravity', 'local'])
    mkdirSync(at(keeper), { recursive: true });
};

describe('which folder an agent gets', () => {
  it('is its own, and that of model servers for a run on one', () => {
    expect(['claude', 'codex', 'copilot', 'antigravity'].map((agent) => signInFor(agent, 'auto'))).toEqual([
      'claude',
      'codex',
      'copilot',
      'antigravity',
    ]);
    expect(signInFor('opencode')).toBe('local');
    expect(signInFor('claude', 'local/abc/qwen')).toBe('local');
    expect(signInFor('aider', 'sonnet')).toBeUndefined();
  });

  it('leads its CLI there and opens no other', () => {
    separate();
    expect(signInAccess('claude')).toEqual({
      env: { CLAUDE_CONFIG_DIR: at('claude/.claude') },
      closed: at(),
      open: [at('claude')],
    });
    expect(signInAccess('codex').env).toEqual({ CODEX_HOME: at('codex/.codex') });
    expect(signInAccess('copilot').env).toEqual({ COPILOT_HOME: at('copilot/.copilot') });
    expect(signInAccess('antigravity').env).toEqual({ HOME: at('antigravity') });
    expect(signInAccess('local').env).toEqual({ EMBERLINE_LOCAL_HOME: at('local') });
    expect(signInAccess(undefined)).toEqual({ env: {}, closed: at(), open: [] });
    // A person's terminal keeps the runner's home: agy's wrapper goes to its own by itself.
    expect(signInAccess('all')).toMatchObject({ closed: null, open: { length: 5 } });
    expect(signInAccess('all').env).not.toHaveProperty('HOME');
  });

  it("is the runner's home while there is none, with nothing closed", () => {
    expect(homeOf('claude', home)).toBe(home);
    expect(signInAccess('claude')).toEqual({ env: {}, closed: null, open: [] });
    // One that could not be moved stays there, and the others are separate all the same.
    mkdirSync(at('codex'), { recursive: true });
    expect(homeOf('claude', home)).toBe(home);
    expect(signInAccess('claude')).toEqual({ env: {}, closed: at(), open: [] });
  });
});

describe('what a process may open', () => {
  let t: TestApp;
  beforeEach(async () => {
    t = await createTestApp();
  });
  afterEach(() => t.close());

  it('closes the sign-ins to every project command, but for the agent it runs', () => {
    separate();
    const root = t.config.workspacesDir;
    const work = path.join(root, 'work');
    mkdirSync(work);
    const confine = confineForProjects(t.db, root);
    expect(confine(work)).toEqual({ root, write: [work], read: [], closed: [at()] });
    expect(confine(work, 'codex')).toEqual({ root, write: [work, at('codex')], read: [], closed: [at()] });
    expect(confine(work, 'all')).not.toHaveProperty('closed');
    // An agent that answers outside a project, such as a reviewer, and what is no agent's.
    expect(confine('/tmp', 'claude')).toEqual({
      root,
      write: [root, at('claude')],
      read: [],
      closed: [at()],
    });
    expect(confine('/tmp')).toBeUndefined();
    expect(confine(root, 'all')).toBeUndefined();
  });
});

describe('reading from the new place', () => {
  const root = () => path.join(home, '.claude/projects');

  it('finds the log of a run from before the move, and takes none from elsewhere', () => {
    const old = path.join(root(), 'p/s.jsonl');
    expect(sessionLog(old, root())).toEqual({ file: old, root: root() });
    separate();
    const projects = at('claude/.claude/projects');
    const local = at('local/.claude/projects');
    expect(sessionLog(old, root())).toEqual({ file: `${projects}/p/s.jsonl`, root: projects });
    expect(sessionLog(`${projects}/p/s.jsonl`, root())).toEqual({
      file: `${projects}/p/s.jsonl`,
      root: projects,
    });
    for (const name of ['emberline-local/projects/p/s.jsonl', 'emberline-opencode/r.jsonl'])
      expect(sessionLog(path.join(root(), name), root())).toEqual({
        file: path.join(local, name),
        root: local,
      });
    for (const refused of [
      at('codex/.codex/s.jsonl'),
      `${projects}/../../s.jsonl`,
      `${projects}/s.txt`,
      '/etc/s.jsonl',
    ])
      expect(sessionLog(refused, root()), refused).toBeNull();
  });

  it('reads activity, tokens and usage of old and new runs there', async () => {
    separate();
    put(at('claude/.claude/projects/p/s.jsonl'), answer('m1'));
    put(at('local/.claude/projects/emberline-local/projects/p/l.jsonl'), answer('m2', 'qwen'));
    const old = path.join(root(), 'p/s.jsonl');
    expect(readTranscriptUsage(old, root())).toMatchObject({ inputTokens: 90, outputTokens: 10 });
    const format = {
      version: 1,
      createReader: () => ({ push: () => undefined, turns: [], turnsOmitted: 0 }),
    } as unknown as Parameters<SessionLogs['read']>[1];
    expect(
      await new SessionLogs(root()).read(old, format, { clean: (s: string) => s, secretsKey: '' }),
    ).not.toHaveProperty('problem');
    const run = {
      agent: 'claude',
      model: 'opus',
      worktreePath: '/w',
      transcriptPath: old,
      createdAt: new Date(Date.now() - 1000),
      endedAt: null,
    };
    const turns = new RunTurns(home);
    expect(await turns.read(run)).toBe(true);
    const seen: string[] = [];
    turns.figure('keys', () => ({ add: ({ key }) => seen.push(key), take: () => undefined }));
    expect(seen).toHaveLength(1);
    const usage = await claudeUsageTelemetry(home, { forceRefresh: true });
    expect(usage.providerTokens?.claude?.weeklyTokens.totalTokens).toBe(100);
    expect(Object.values(usage.providerTokens ?? {}).map((p) => p?.weeklyTokens.totalTokens)).toEqual(
      expect.arrayContaining([100, 100]),
    );
  });

  it("sees a Console login in Claude's own folder, and gh's for Copilot in the runner's home", () => {
    separate();
    expect(hasClaudeTokens(at('claude'))).toBe(false);
    put(at('claude/.claude/.claude.json'), JSON.stringify({ primaryApiKey: 'k' }));
    expect(hasClaudeTokens(at('claude'))).toBe(true);
    put(path.join(home, '.config/gh/hosts.yml'), 'github.com:\n  oauth_token: x\n');
    expect(hasCopilotLogin(at('copilot'))).toBe(false);
    expect(hasCopilotLogin(at('copilot'), home)).toBe(true);
  });
});
