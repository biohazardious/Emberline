import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cliServers, type ProviderLaunchContext } from '@emberline/adapter-sdk';
import { describe, expect, it } from 'vitest';
import {
  BACKGROUND_STEP,
  buildOpenCodeLaunchSpec,
  openCodeAdapter,
  openCodeConfig,
  openCodeQuestion,
  openCodeTimeline,
} from './index.js';

const RUNNER = path.dirname(fileURLToPath(new URL('../runner/emberline-opencode.mjs', import.meta.url)));
const endpoint = {
  baseUrl: 'http://192.168.1.20:11434',
  key: 'the-servers-key',
  model: 'qwen3-coder:30b',
  contextTokens: 65_536,
};

/** What `opencode run --format json` 2.6.6 printed for a run that writes a file and answers. */
const EVENTS = [
  { type: 'step_start', timestamp: 1000, part: { type: 'step-start' } },
  {
    type: 'tool_use',
    timestamp: 1500,
    part: {
      id: 'call_1',
      tool: 'write',
      state: { status: 'completed', input: { path: '/w/hello.txt', content: 'hi' }, output: 'Wrote file' },
    },
  },
  {
    type: 'step_finish',
    timestamp: 2000,
    part: {
      reason: 'tool-calls',
      tokens: { input: 100, output: 10, reasoning: 0, cache: { read: 0, write: 0 } },
    },
  },
  { type: 'step_start', timestamp: 2000, part: { type: 'step-start' } },
  { type: 'text', timestamp: 2500, part: { text: 'All done here.' } },
  {
    type: 'step_finish',
    timestamp: 3000,
    part: { reason: 'stop', tokens: { input: 200, output: 30, reasoning: 0, cache: { read: 0, write: 0 } } },
  },
];
const retry = (attempt: number) => ({
  type: 'retry',
  timestamp: 1000 + attempt,
  attempt,
  error: { type: 'provider.transport', message: 'ECONNREFUSED: Unable to connect.' },
});

/** Runs a prompt with a stand-in for OpenCode that prints `events` and then waits, or ends. */
function run(events: object[], { hangs = false, question = false, plan = false } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'opencode-'));
  execFileSync('git', ['init', '-q', dir]);
  writeFileSync(path.join(dir, 'events'), events.map((e) => JSON.stringify(e)).join('\n') + '\n');
  const fake = path.join(dir, 'opencode');
  writeFileSync(
    fake,
    `#!/bin/sh\nfor a in "$@"; do echo "$a"; done > "${dir}/args"\ncat > "${dir}/input"\nenv > "${dir}/env"\ncat "${dir}/events"\n${hangs ? 'exec sleep 30' : ''}\n`,
    { mode: 0o755 },
  );
  const hook = path.join(dir, 'hook');
  writeFileSync(hook, `#!/bin/sh\nprintf '%s %s\\n' "$1" "$(cat)" >> "${dir}/hooks"\n`, { mode: 0o755 });
  writeFileSync(path.join(dir, 'hooks'), '');
  process.env.EMBERLINE_OPENCODE_COMMAND = fake;
  let spec;
  try {
    spec = question
      ? openCodeQuestion(endpoint, 'What now?')
      : buildOpenCodeLaunchSpec({
          runId: `oc-${path.basename(dir)}`,
          hookToken: 't',
          coreUrl: 'http://core:7420',
          hookCommand: hook,
          permissionMode: plan ? 'plan' : 'auto',
          prompt: 'create hello.txt',
          extraEnv: {},
          endpoint,
          claude: {},
        } satisfies ProviderLaunchContext);
  } finally {
    delete process.env.EMBERLINE_OPENCODE_COMMAND;
  }
  const result = spawnSync(spec.file, spec.args, {
    cwd: dir,
    env: { PATH: `${RUNNER}:${process.env.PATH}`, HOME: dir, OPENAI_API_KEY: 'cloud-key', ...spec.env },
    encoding: 'utf8',
    timeout: 25_000,
  });
  const read = (name: string) => readFileSync(path.join(dir, name), 'utf8');
  const hooks = read('hooks')
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const space = line.indexOf(' ');
      return {
        event: line.slice(0, space),
        payload: JSON.parse(line.slice(space + 1)) as Record<string, string>,
      };
    });
  return { dir, result, hooks, env: read('env'), args: read('args').split('\n'), input: read('input') };
}

describe('the live browser for OpenCode', () => {
  const endpoint = { baseUrl: 'http://server', key: 'k', model: 'm' } as Parameters<typeof openCodeConfig>[0];

  it('is there for a run that may use it, never for one that only reads', () => {
    const servers = cliServers({ browserTools: true, mcpServers: { docs: { url: 'https://docs' } } });
    expect(openCodeConfig(endpoint, 'edit', servers)).toMatchObject({
      mcp: {
        servers: {
          emberline_browser: { command: ['emberline-browser-mcp'], codemode: false },
          emberline_tools: { command: ['emberline-tools-mcp'], codemode: false },
        },
      },
    });
    expect(openCodeConfig(endpoint, 'edit')).not.toHaveProperty('mcp');
    expect(openCodeConfig(endpoint, 'read', servers)).not.toHaveProperty('mcp');
    expect(openCodeConfig(endpoint, 'none').permissions).toEqual([
      { action: '*', resource: '*', effect: 'deny' },
    ]);
  });
});

describe('an OpenCode run', () => {
  it('works on the server alone, with settings of its own', () => {
    const { env, args, input, result } = run(EVENTS);
    expect(result.status).toBe(0);
    expect(args[args.indexOf('--model') + 1]).toBe('emberline/qwen3-coder:30b');
    expect(input).toBe('create hello.txt');
    expect(args).not.toContain('create hello.txt');
    expect(env).toMatch(/^OPENCODE_CONFIG_DIR=.*\/\.git\/emberline-local\/opencode$/m);
    expect(env).toMatch(/^EMBERLINE_LOCAL_KEY=the-servers-key$/m);
    expect(env).not.toContain('cloud-key');
    const config = openCodeConfig(endpoint, 'edit');
    expect(config.policies).toEqual([
      { action: 'provider.use', resource: '*', effect: 'deny' },
      { action: 'provider.use', resource: 'emberline', effect: 'allow' },
    ]);
    // The key travels in the environment only: the settings may end up in a log.
    expect(JSON.stringify(config)).not.toContain('the-servers-key');
  }, 30_000);

  it('is told when it may only plan: it has no tools for the work, and would look for them forever', () => {
    expect(run(EVENTS, { plan: true }).input).toMatch(/^create hello\.txt[^]*\n\n## Plan only\n.+/);
    expect(run(EVENTS).input).not.toContain('Plan only');
  }, 30_000);

  it('shows its work, and logs it where Emberline reads turns, the answer and tokens', () => {
    const { hooks, result } = run(EVENTS);
    expect(result.stdout).toContain('write /w/hello.txt');
    expect(result.stdout).toContain('All done here.');
    expect(result.stdout).toContain('300 tokens read, 40 written, 20 tokens per second');
    const log = hooks.find((h) => h.event === 'SessionStart')!.payload.transcript_path!;
    expect(log).toMatch(/\/\.claude\/projects\/emberline-opencode\/oc-.*\.jsonl$/);
    const reader = openCodeTimeline.createReader();
    for (const line of readFileSync(log, 'utf8').split('\n')) reader.push(line);
    expect(reader.turns).toHaveLength(1);
    expect(reader.turns[0]).toMatchObject({
      prompt: 'create hello.txt',
      steps: [{ kind: 'edit', text: '/w/hello.txt', state: 'ok' }],
      answer: 'All done here.',
      files: ['/w/hello.txt'],
      error: null,
    });
    expect(hooks.at(-1)?.event).toBe('Stop');
  }, 30_000);

  it('starts a new conversation when it is told to, and otherwise keeps the one it has', () => {
    const command = (newConversation?: boolean) =>
      buildOpenCodeLaunchSpec({
        runId: 'r-1',
        hookToken: 't',
        coreUrl: 'http://core:7420',
        hookCommand: 'emberline-hook',
        permissionMode: 'auto',
        prompt: 'go on',
        extraEnv: {},
        endpoint,
        claude: {},
        newConversation,
      }).args.join(' ');
    expect(command(true)).toContain('rm -f "$OPENCODE_DB"');
    expect(command()).not.toContain('rm -f "$OPENCODE_DB"');
  });

  it('gives up on a server that is away, as a wait and not as a failure', () => {
    const { hooks, result } = run([1, 2, 3, 4, 5].map(retry), { hangs: true });
    expect(result.status).not.toBe(0);
    const failure = hooks.find((h) => h.event === 'StopFailure')!;
    expect(failure.payload.message).toContain('Cannot reach the model server');
    expect(openCodeAdapter.transientErrorFromHook('StopFailure', failure.payload)).toEqual({
      message: 'The model server stopped answering',
    });
  }, 30_000);

  it('fails when OpenCode reports an error, whatever its exit code', () => {
    const { hooks } = run([{ type: 'error', timestamp: 1, error: { message: 'Model unavailable' } }]);
    const failure = hooks.find((h) => h.event === 'StopFailure')!;
    expect(failure.payload.message).toContain('Model unavailable');
    expect(openCodeAdapter.transientErrorFromHook('StopFailure', failure.payload)).toBeUndefined();
  }, 30_000);

  it('answers a question with its words only and may change nothing', () => {
    const { result } = run(EVENTS, { question: true });
    expect(result.stdout).toBe('All done here.');
    const rules = openCodeConfig(endpoint, 'read').permissions as { action: string; effect: string }[];
    expect(rules[0]).toMatchObject({ action: '*', effect: 'deny' });
    expect(rules.slice(1).map((r) => `${r.effect} ${r.action}`)).toEqual([
      'allow read',
      'allow glob',
      'allow grep',
    ]);
  }, 30_000);
});

/** What OpenCode 2.6.7 logs when it answered while a command still runs. */
describe('a command OpenCode waits for after its answer', () => {
  const wait = {
    type: 'background_wait',
    timestamp: 3010,
    jobs: [{ id: 'sh_1', kind: 'shell', title: 'dotnet run' }],
  };
  const [text, finish] = EVENTS.slice(-2);
  const before = [{ type: 'prompt', timestamp: 900, text: 'start it' }, ...EVENTS.slice(0, -2)];
  const read = (events: object[]) => {
    const reader = openCodeTimeline.createReader();
    for (const event of events) reader.push(JSON.stringify(event));
    return reader.turns.at(-1)!;
  };
  const waiting = expect.objectContaining({
    id: expect.stringMatching(`^${BACKGROUND_STEP}`),
    kind: 'command',
    text: 'dotnet run',
    state: 'running',
  });

  // The order of these lines differs from run to run.
  it.each([
    ['last', [text, finish, wait]],
    ['before the end of the answer', [text, wait, finish]],
    ['before the answer', [wait, text, finish]],
  ])('is a running step, with the wait logged %s', (_, events) => {
    const turn = read([...before, ...(events as object[])]);
    expect(turn.steps).toContainEqual(waiting);
    expect(turn.endedAt).toBeNull();
  });

  it('is over when OpenCode goes on', () => {
    const turn = read([
      ...before,
      ...(EVENTS.slice(-2) as object[]),
      wait,
      { type: 'step_start', timestamp: 4000, part: {} },
      { type: 'text', timestamp: 4100, part: { text: 'The app works.' } },
      { type: 'step_finish', timestamp: 4200, part: { reason: 'stop' } },
    ]);
    expect(turn.steps.filter((step) => step.state === 'running')).toEqual([]);
    expect(turn).toMatchObject({ answer: 'The app works.', endedAt: new Date(4200).toISOString() });
  });
});
