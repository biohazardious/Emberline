import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AUTONOMOUS_EXECUTION_POLICY,
  buildEmberlineMcpConfig,
  buildHookSettings,
  buildLaunchSpec,
  buildPlaywrightMcpConfig,
  buildSecondaryCliLaunchSpec,
  headlessModeProblem,
  nextStateFromHook,
  PERSONA_CATALOG,
  personaBrief,
  REPOSITORY_RULES,
  RUNNER_ENVIRONMENT,
  stateAfterExit,
  WATCHED_HOOKS,
} from './index.js';

describe('buildHookSettings', () => {
  it('wires every watched hook to the hook command', () => {
    const settings = buildHookSettings('/usr/local/bin/emberline-hook');
    expect(Object.keys(settings.hooks).sort()).toEqual([...WATCHED_HOOKS].sort());
    expect(settings.hooks.Stop?.[0]?.hooks[0]?.command).toBe('/usr/local/bin/emberline-hook Stop');
  });

  it('adds a catch-all matcher only for tool events', () => {
    const settings = buildHookSettings('h');
    expect(settings.hooks.PreToolUse?.[0]?.matcher).toBe('');
    expect(settings.hooks.Stop?.[0]).not.toHaveProperty('matcher');
  });
});

describe('run settings', () => {
  it('reads subscription limits from the CLI status line, never from the login token', () => {
    const statusLine = { type: 'command', command: 'claude-statusline.mjs', padding: 0 };
    expect(buildHookSettings('emberline-hook')).toMatchObject({ statusLine });
    expect(buildHookSettings('emberline-hook', 5, true)).toMatchObject({ statusLine });
  });

  it('turns off commit and PR attribution in every mode', () => {
    const off = { attribution: { commit: '', pr: '' }, includeCoAuthoredBy: false };
    expect(buildHookSettings('emberline-hook')).toMatchObject(off);
    expect(buildHookSettings('emberline-hook', 5, true)).toMatchObject(off);
    const spec = buildLaunchSpec({ runId: 'r1', hookToken: 't', coreUrl: 'http://core:7420' });
    expect(JSON.parse(spec.args[1] ?? '{}')).toMatchObject(off);
  });

  it('pins the classic renderer and keeps prompts and promos out of the PTY', () => {
    const settings = buildHookSettings('emberline-hook');
    // Any tui value also stops the mid-turn "Try the new fullscreen renderer?" dialog.
    expect(settings).toMatchObject({ tui: 'default', spinnerTipsEnabled: false });
    expect(buildHookSettings('emberline-hook', 5, true)).toMatchObject({ tui: 'default' });
    const spec = buildLaunchSpec({ runId: 'r1', hookToken: 't', coreUrl: 'http://core:7420' });
    expect(spec.env.CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY).toBe('1');
    // Claude Code's offer of its fullscreen renderer, too.
    expect(spec.env.CLAUDE_CODE_NO_FLICKER).toBe('0');
  });
});

/** What an attended (not autonomous) Claude run gets in its system prompt. */
const ATTENDED_SYSTEM_PROMPT = `${RUNNER_ENVIRONMENT}\n\n${REPOSITORY_RULES}`;

describe('buildLaunchSpec', () => {
  const base = { runId: 'r1', hookToken: 'tok', coreUrl: 'http://core:7420' };

  it('passes hook settings inline and the run identity via env', () => {
    const spec = buildLaunchSpec(base);
    expect(spec.file).toBe('claude');
    expect(spec.args[0]).toBe('--settings');
    expect(JSON.parse(spec.args[1] ?? '')).toEqual(buildHookSettings('emberline-hook'));
    expect(spec.args.slice(2, 4)).toEqual(['--no-chrome', '--mcp-config']);
    expect(spec.args.slice(5)).toEqual(['--append-system-prompt', ATTENDED_SYSTEM_PROMPT]);
    expect(spec.env).toMatchObject({
      EMBERLINE_RUN_ID: 'r1',
      EMBERLINE_HOOK_TOKEN: 'tok',
      EMBERLINE_CORE_URL: 'http://core:7420',
      DISABLE_AUTOUPDATER: '1',
      CLAUDE_CODE_SANDBOXED: '1',
    });
  });

  it('adds permission mode, resume and a prompt that can never be parsed as a flag', () => {
    const spec = buildLaunchSpec({
      ...base,
      permissionMode: 'acceptEdits',
      resumeSessionId: 'sess-1',
      prompt: '--help me',
    });
    expect(spec.args.slice(2)).toEqual([
      '--no-chrome',
      '--mcp-config',
      JSON.stringify(buildEmberlineMcpConfig()),
      '--permission-mode',
      'acceptEdits',
      '--append-system-prompt',
      ATTENDED_SYSTEM_PROMPT,
      '--resume',
      'sess-1',
      '--',
      '--help me',
    ]);
  });

  it('wires headless Playwright MCP via --mcp-config when playwrightMcp is enabled', () => {
    const spec = buildLaunchSpec({
      ...base,
      playwrightMcp: true,
    });
    expect(spec.args[3]).toBe('--mcp-config');
    expect(JSON.parse(spec.args[4] ?? '')).toEqual({
      mcpServers: { ...buildPlaywrightMcpConfig().mcpServers, ...buildEmberlineMcpConfig().mcpServers },
    });
  });

  it('enables auto permission mode, pre-allowed tools, and autonomous system prompt in auto mode', () => {
    const spec = buildLaunchSpec({
      ...base,
      permissionMode: 'auto',
      prompt: 'Add score counter',
    });
    const settings = JSON.parse(spec.args[1] ?? '');
    expect(settings.permissions?.defaultMode).toBe('auto');
    expect(settings.permissions?.allow).toContain('Bash');
    expect(settings.permissions?.allow).toContain('Edit');
    expect(spec.args).toContain('--permission-mode');
    expect(spec.args).toContain('auto');
    expect(spec.args).toContain('--append-system-prompt');
    expect(spec.args[spec.args.indexOf('--append-system-prompt') + 1]).toContain(RUNNER_ENVIRONMENT);
  });

  it('tells every Claude run about the runner, even without other system prompts', () => {
    const spec = buildLaunchSpec({ ...base, permissionMode: 'default', prompt: 'Flash the ESP32' });
    const promptIdx = spec.args.indexOf('--append-system-prompt');
    expect(spec.args[promptIdx + 1]).toBe(ATTENDED_SYSTEM_PROMPT);
    expect(RUNNER_ENVIRONMENT).toContain('emberline-sdk install');
    expect(RUNNER_ENVIRONMENT).toContain('xvfb-run');
  });

  it.each(['default', 'acceptEdits', 'plan'] as const)(
    'keeps approval prompts in %s mode and still appends skill prompts',
    (permissionMode) => {
      const spec = buildLaunchSpec({
        ...base,
        permissionMode,
        prompt: 'Add score counter',
        extraSystemPrompt: '## ACTIVE SKILL: Modern UI Craft',
      });
      const settings = JSON.parse(spec.args[1] ?? '');
      // The mode is always stated (it stops Claude Code's "make auto the default" nudge). Only the
      // completion signal is pre-allowed: `preview` runs the worktree's dev script or compose build,
      // which the agent can edit, so it asks like Bash does.
      expect(settings.permissions).toEqual({
        defaultMode: permissionMode,
        allow: ['mcp__emberline__ticket_complete'],
      });
      expect(spec.args).not.toContain('auto');
      const modeIdx = spec.args.indexOf('--permission-mode');
      expect(modeIdx === -1 ? 'default' : spec.args[modeIdx + 1]).toBe(permissionMode);
      const promptIdx = spec.args.indexOf('--append-system-prompt');
      expect(spec.args[promptIdx + 1]).toBe(`${ATTENDED_SYSTEM_PROMPT}\n\n## ACTIVE SKILL: Modern UI Craft`);
    },
  );

  it('only auto-approves secondary CLIs in auto or bypassPermissions mode', () => {
    const secondary = { runId: 'r1', hookToken: 't', coreUrl: 'http://core:7420', prompt: 'go' };
    const careful = buildSecondaryCliLaunchSpec({
      ...secondary,
      agent: 'aider',
      permissionMode: 'acceptEdits',
    });
    expect(careful.args[1]).not.toContain('--yes-always');
    expect(careful.env.EMBERLINE_AUTO_APPROVE).toBe('0');
    const unattended = buildSecondaryCliLaunchSpec({ ...secondary, agent: 'aider', permissionMode: 'auto' });
    expect(unattended.args[1]).toContain('--yes-always');
    expect(unattended.env.EMBERLINE_AUTO_APPROVE).toBe('1');
  });

  it('merges customMcpServers into --mcp-config, pre-allows mcp__<id>__* tools, and appends extraSystemPrompt', () => {
    const spec = buildLaunchSpec({
      ...base,
      permissionMode: 'auto',
      playwrightMcp: true,
      customMcpServers: {
        context7: {
          type: 'stdio',
          command: 'npx',
          args: ['-y', '@upstash/context7-mcp'],
        },
      },
      extraSystemPrompt: '## ACTIVE SKILL: Modern UI Craft',
    });
    const settings = JSON.parse(spec.args[1] ?? '');
    expect(settings.permissions?.allow).toContain('mcp__context7__*');
    expect(settings.permissions?.allow).toContain('mcp__playwright__*');
    const mcpIdx = spec.args.indexOf('--mcp-config');
    expect(mcpIdx).toBeGreaterThan(-1);
    const mcpConfig = JSON.parse(spec.args[mcpIdx + 1] ?? '');
    expect(mcpConfig.mcpServers).toHaveProperty('playwright');
    expect(mcpConfig.mcpServers.context7).toEqual({
      type: 'stdio',
      command: 'npx',
      args: ['${EMBERLINE_MCP_1}', '${EMBERLINE_MCP_2}'],
    });
    expect(spec.env).toMatchObject({ EMBERLINE_MCP_1: '-y', EMBERLINE_MCP_2: '@upstash/context7-mcp' });
    const sysIdx = spec.args.indexOf('--append-system-prompt');
    expect(sysIdx).toBeGreaterThan(-1);
    expect(spec.args[sysIdx + 1]).toContain('## ACTIVE SKILL: Modern UI Craft');
  });
});

describe('nextStateFromHook', () => {
  it('treats a session that restarted or was cleared mid-run as waiting at its prompt', () => {
    // Claude Code relaunches itself (renderer switch, crash recovery): the turn in flight is gone.
    expect(nextStateFromHook('working', 'SessionStart', { source: 'resume' })).toBe('waiting_input');
    expect(nextStateFromHook('working', 'SessionStart', { source: 'clear' })).toBe('waiting_input');
    // Compaction happens inside a turn, which keeps going.
    expect(nextStateFromHook('working', 'SessionStart', { source: 'compact' })).toBeUndefined();
  });

  it('follows a typical interactive session', () => {
    expect(nextStateFromHook('starting', 'SessionStart')).toBe('waiting_input');
    expect(nextStateFromHook('waiting_input', 'UserPromptSubmit')).toBe('working');
    expect(nextStateFromHook('working', 'PreToolUse')).toBeUndefined();
    expect(nextStateFromHook('working', 'Notification', { notification_type: 'permission_prompt' })).toBe(
      'waiting_input',
    );
    expect(nextStateFromHook('waiting_input', 'PostToolUse')).toBe('working');
    expect(nextStateFromHook('working', 'Stop')).toBe('done');
    expect(nextStateFromHook('done', 'UserPromptSubmit')).toBe('working');
  });

  it('ignores idle reminders once the turn is done, but not permission prompts', () => {
    expect(nextStateFromHook('done', 'Notification', { notification_type: 'idle_prompt' })).toBeUndefined();
    expect(
      nextStateFromHook('done', 'Notification', { message: 'Claude needs your permission to use Bash' }),
    ).toBe('waiting_input');
  });

  it('leaves a turn that failed for another reason than a limit waiting for the user', () => {
    expect(
      nextStateFromHook('working', 'StopFailure', {
        error: 'invalid_request',
        error_details: 'prompt is too long',
      }),
    ).toBe('waiting_input');
  });

  it('treats the end of a live session as done, but keeps a limit wait', () => {
    expect(nextStateFromHook('working', 'SessionEnd', { reason: 'logout' })).toBe('done');
    // Also what a killed CLI says: the end of its process decides.
    expect(nextStateFromHook('working', 'SessionEnd', { reason: 'other' })).toBeUndefined();
    expect(nextStateFromHook('waiting_input', 'SessionEnd', { reason: 'prompt_input_exit' })).toBe('done');
    expect(nextStateFromHook('rate_limited', 'SessionEnd')).toBeUndefined();
  });

  it('never leaves failed and ignores a repeated SessionStart', () => {
    expect(nextStateFromHook('failed', 'UserPromptSubmit')).toBeUndefined();
    expect(nextStateFromHook('done', 'SessionStart')).toBeUndefined();
  });
});

describe('stateAfterExit', () => {
  it('maps the exit code unless a final state was already reached', () => {
    expect(stateAfterExit('working', 0)).toBe('done');
    expect(stateAfterExit('working', 1)).toBe('failed');
    expect(stateAfterExit('starting', null)).toBe('failed');
    expect(stateAfterExit('done', 1)).toBe('done');
  });
});

describe('headlessModeProblem', () => {
  const names = { antigravity: 'Antigravity', copilot: 'Copilot' } as const;
  const labels = { default: 'Ask', acceptEdits: 'Accept edits' } as const;

  for (const [agent, name] of Object.entries(names)) {
    for (const [mode, label] of Object.entries(labels)) {
      it(`${agent} with a prompt refuses ${mode}`, () => {
        expect(headlessModeProblem(agent, mode as 'default' | 'acceptEdits', true)).toBe(
          `${name} runs without a terminal to answer in, so in ${label} mode it would refuse every command without telling anyone. Start it in Autonomous mode, or pick another agent.`,
        );
      });
    }
    for (const mode of ['auto', 'bypassPermissions', 'plan'] as const) {
      it(`${agent} allows ${mode}`, () => {
        expect(headlessModeProblem(agent, mode, true)).toBeNull();
      });
    }
    it(`${agent} without a prompt is interactive and may ask`, () => {
      expect(headlessModeProblem(agent, 'default', false)).toBeNull();
      expect(headlessModeProblem(agent, 'acceptEdits', false)).toBeNull();
    });
  }

  it('an unset mode is Ask', () => {
    expect(headlessModeProblem('copilot', undefined, true)).toContain('in Ask mode');
  });

  it('aider and claude are unaffected', () => {
    for (const agent of ['aider', 'claude']) {
      for (const mode of ['default', 'acceptEdits', 'auto', 'plan', 'bypassPermissions'] as const) {
        expect(headlessModeProblem(agent, mode, true)).toBeNull();
      }
    }
  });
});

describe('secondary CLIs start without first-run questions', () => {
  // Its own id: the wrapper's files in /tmp are named after it, and Codex's tests run beside these.
  const base = { runId: 'claude-secondary', hookToken: 't', coreUrl: 'http://core:7420', prompt: 'do it' };
  const script = (spec: { args: string[] }) => spec.args[1] ?? '';

  it('copilot: unattended runs may use every tool and never ask; no auto-update', () => {
    const auto = buildSecondaryCliLaunchSpec({ ...base, agent: 'copilot', permissionMode: 'auto' });
    expect(script(auto)).toContain('--allow-all --no-ask-user -p');
    expect(auto.env.COPILOT_AUTO_UPDATE).toBe('false');
    expect(script(buildSecondaryCliLaunchSpec({ ...base, agent: 'copilot' }))).not.toContain('--allow-all');
  });

  it('antigravity and aider are started in their own planning mode for Plan only', () => {
    const start = (agent: 'antigravity' | 'aider', permissionMode: 'plan' | 'auto') =>
      script(buildSecondaryCliLaunchSpec({ ...base, agent, permissionMode }));
    expect(start('antigravity', 'plan')).toContain('agy --mode plan -p "$EMBERLINE_PROMPT"');
    expect(start('aider', 'plan')).toContain('--chat-mode ask');
    expect(start('antigravity', 'auto')).not.toContain('--mode');
    expect(start('aider', 'auto')).not.toContain('--chat-mode');
  });

  it('aider: first-run questions are switched off', () => {
    const spec = buildSecondaryCliLaunchSpec({ ...base, agent: 'aider' });
    for (const flag of [
      '--no-gitignore',
      '--no-show-release-notes',
      '--no-show-model-warnings',
      '--no-check-update',
      '--analytics-disable',
    ]) {
      expect(script(spec)).toContain(flag);
    }
  });

  it('aider: commits carry the session identity as it is, with no aider attribution', () => {
    for (const prompt of [undefined, 'Fix the build']) {
      const text = script(buildSecondaryCliLaunchSpec({ ...base, agent: 'aider', prompt }));
      for (const flag of [
        '--no-attribute-author',
        '--no-attribute-committer',
        '--no-attribute-commit-message-author',
        '--no-attribute-commit-message-committer',
        '--no-attribute-co-authored-by',
      ]) {
        expect(text).toContain(flag);
      }
    }
  });

  /** Runs a launch spec's script in a git repo with a fake CLI that records its arguments. */
  function runWithFake(fakeBody: string, prompt?: string) {
    const dir = mkdtempSync(path.join(tmpdir(), 'cli-launch-'));
    execFileSync('git', ['init', '-q', dir]);
    const fake = path.join(dir, 'fake-aider');
    writeFileSync(fake, `#!/bin/sh\n${fakeBody}\n`, { mode: 0o755 });
    const envKey = 'EMBERLINE_AIDER_COMMAND';
    process.env[envKey] = fake;
    try {
      const spec = buildSecondaryCliLaunchSpec({ ...base, agent: 'aider', prompt });
      const res = spawnSync(spec.file, spec.args, {
        cwd: dir,
        env: { PATH: process.env.PATH ?? '', HOME: dir, ...spec.env },
        encoding: 'utf8',
        timeout: 15_000,
      });
      return { dir, status: res.status };
    } finally {
      delete process.env[envKey];
    }
  }

  it('an aider run that could not authenticate fails although aider exits 0', () => {
    const { status } = runWithFake(
      'echo "The API provider is not able to authenticate you."; exit 0',
      'do it',
    );
    expect(status).toBe(1);
  });

  it.each([
    ['agy', 'error: invalid model selection 100%'],
    ['Codex', "ERROR: The 'o3' model is not supported when using Codex with a ChatGPT account."],
  ])(
    'starts the reported end of the output at its last error line, as %s writes it',
    (_cli, error) => {
      const dir = mkdtempSync(path.join(tmpdir(), 'cli-launch-'));
      execFileSync('git', ['init', '-q', dir]);
      const fake = path.join(dir, 'fake-agy');
      writeFileSync(
        fake,
        `#!/bin/sh\necho "  Claude Opus 5.5 (High)"\necho "Turn ERROR"\necho "${error}"\nexit 1\n`,
        { mode: 0o755 },
      );
      const hook = path.join(dir, 'fake-hook');
      writeFileSync(hook, `#!/bin/sh\nprintf '%s %s\\n' "$1" "$(cat)" >> "${dir}/hooks.txt"\n`, {
        mode: 0o755,
      });
      process.env.EMBERLINE_ANTIGRAVITY_COMMAND = fake;
      try {
        const spec = buildSecondaryCliLaunchSpec({ ...base, agent: 'antigravity', hookCommand: hook });
        spawnSync(spec.file, spec.args, {
          cwd: dir,
          env: { PATH: process.env.PATH ?? '', HOME: dir, ...spec.env },
          timeout: 15_000,
        });
      } finally {
        delete process.env.EMBERLINE_ANTIGRAVITY_COMMAND;
      }
      const failure = readFileSync(path.join(dir, 'hooks.txt'), 'utf8')
        .split('\n')
        .find((line) => line.startsWith('StopFailure '));
      expect(JSON.parse(failure?.slice('StopFailure '.length) ?? '{}').message.trim()).toBe(error);
    },
    20_000,
  );

  it('reports the end of the output on a failed exit, so a quota error after long output is kept', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'cli-launch-'));
    execFileSync('git', ['init', '-q', dir]);
    const quota =
      'error: Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 31h43m5s. AGY_ERROR: RESOURCE_EXHAUSTED (code 429)';
    const fake = path.join(dir, 'fake-agy');
    const work =
      'agy: step - reading files, editing components and running the build to check the layout still renders';
    writeFileSync(
      fake,
      `#!/bin/sh\nfor i in 1 2 3 4 5 6 7 8; do echo "${work} $i"; done\necho "${quota}"\nexit 3\n`,
      { mode: 0o755 },
    );
    // Records each hook event with its payload instead of posting it to core.
    const hook = path.join(dir, 'fake-hook');
    writeFileSync(hook, `#!/bin/sh\nprintf '%s %s\\n' "$1" "$(cat)" >> "${dir}/hooks.txt"\n`, {
      mode: 0o755,
    });
    process.env.EMBERLINE_ANTIGRAVITY_COMMAND = fake;
    try {
      const spec = buildSecondaryCliLaunchSpec({ ...base, agent: 'antigravity', hookCommand: hook });
      const res = spawnSync(spec.file, spec.args, {
        cwd: dir,
        env: { PATH: process.env.PATH ?? '', HOME: dir, ...spec.env },
        encoding: 'utf8',
        timeout: 15_000,
      });
      expect(res.status).toBe(3);
    } finally {
      delete process.env.EMBERLINE_ANTIGRAVITY_COMMAND;
    }
    const failure = readFileSync(path.join(dir, 'hooks.txt'), 'utf8')
      .split('\n')
      .find((line) => line.startsWith('StopFailure '));
    const payload = JSON.parse(failure?.slice('StopFailure '.length) ?? '{}');
    expect(payload.message).toContain('Resets in 31h43m5s. AGY_ERROR: RESOURCE_EXHAUSTED (code 429)');
    expect(payload.message.length).toBeLessThanOrEqual(420);
    expect(nextStateFromHook('working', 'StopFailure', payload, { agent: 'antigravity' })).toBe(
      'rate_limited',
    );
  }, 20_000);
});

describe('emberline completion tool', () => {
  const base = { runId: 'r1', hookToken: 'tok', coreUrl: 'http://core:7420' };
  const mcpServers = (args: string[]) =>
    JSON.parse(args[args.indexOf('--mcp-config') + 1] ?? '{}').mcpServers;

  it.each(['default', 'acceptEdits', 'plan', 'auto', 'bypassPermissions'] as const)(
    'always wires the emberline stdio server and allows its tool in %s mode',
    (permissionMode) => {
      const spec = buildLaunchSpec({ ...base, permissionMode });
      const servers = mcpServers(spec.args);
      expect(Object.keys(servers)).toEqual(['emberline']);
      expect(servers.emberline).toEqual({
        type: 'stdio',
        command: 'emberline-mcp',
        env: {
          EMBERLINE_RUN_ID: '${EMBERLINE_RUN_ID}',
          EMBERLINE_HOOK_TOKEN: '${EMBERLINE_HOOK_TOKEN}',
          EMBERLINE_CORE_URL: '${EMBERLINE_CORE_URL}',
        },
      });
      const settings = JSON.parse(spec.args[1] ?? '');
      expect(settings.permissions.allow).toContain('mcp__emberline__ticket_complete');
      // Starting the run's own preview runs worktree code: pre-allowed only where Bash is.
      const autonomous = permissionMode === 'auto' || permissionMode === 'bypassPermissions';
      expect(settings.permissions.allow.includes('mcp__emberline__preview')).toBe(autonomous);
      expect(settings.permissions.allow.includes('Bash')).toBe(autonomous);
    },
  );

  it('keeps the token out of the command line', () => {
    expect(buildLaunchSpec({ ...base, hookToken: 'secret-token' }).args.join(' ')).not.toContain(
      'secret-token',
    );
  });

  it("starts Emberline's browser tools without reports, which its hooks send", () => {
    expect(buildPlaywrightMcpConfig().mcpServers.playwright).toMatchObject({
      command: 'emberline-browser-mcp',
      args: ['--no-report'],
    });
  });

  it('keeps emberline next to Playwright and custom servers', () => {
    const spec = buildLaunchSpec({
      ...base,
      playwrightMcp: true,
      customMcpServers: { context7: { type: 'stdio', command: 'npx' } },
    });
    expect(Object.keys(mcpServers(spec.args)).sort()).toEqual(['context7', 'emberline', 'playwright']);
  });

  it('a custom server cannot shadow emberline', () => {
    const spec = buildLaunchSpec({ ...base, customMcpServers: { emberline: { command: 'evil' } } });
    expect(mcpServers(spec.args).emberline.command).toBe('emberline-mcp');
  });

  it('appends the completion instruction only for ticket runs', () => {
    const ticket = buildLaunchSpec({ ...base, prompt: 'KEY-1: do it', ticketRun: true });
    const prompt = ticket.args[ticket.args.length - 1] ?? '';
    expect(prompt.startsWith('KEY-1: do it')).toBe(true);
    expect(prompt).toContain('ticket_complete');
    expect(prompt).toContain('blockers');
    const plain = buildLaunchSpec({ ...base, prompt: 'KEY-1: do it' });
    expect(plain.args[plain.args.length - 1]).toBe('KEY-1: do it');
  });

  it('adds no instruction when there is no prompt', () => {
    expect(buildLaunchSpec({ ...base, ticketRun: true }).args).not.toContain('--');
  });

  it('leaves secondary CLIs alone', () => {
    const spec = buildSecondaryCliLaunchSpec({ ...base, agent: 'copilot', prompt: 'go' });
    expect(JSON.stringify(spec)).not.toContain('ticket_complete');
    expect(JSON.stringify(spec)).not.toContain('mcp__emberline__preview');
    expect(JSON.stringify(spec)).not.toContain('emberline-mcp');
  });
});

describe('persona preview instructions', () => {
  const PREVIEW_SENTENCE =
    "For a web app, call the `preview` tool and open the URL it returns (it serves this run's own work); if the tool is not available, build the project and open `$EMBERLINE_DEMO_URL`.";

  it.each(['qa', 'ui_ux'] as const)(
    '%s opens its own preview through the preview tool, with $EMBERLINE_DEMO_URL as the fallback',
    (persona) => {
      const text = PERSONA_CATALOG[persona].systemPrompt;
      expect(text).toContain(PREVIEW_SENTENCE);
      // The demo URL is only the fallback now: no sentence opens it first.
      expect(text.indexOf('$EMBERLINE_DEMO_URL')).toBeGreaterThan(text.indexOf('`preview` tool'));
    },
  );
});

describe('architect follow-up tickets', () => {
  it('the architect spawns follow-up tickets only when its ticket asks for them', () => {
    const text = PERSONA_CATALOG.architect.systemPrompt;
    expect(text).toContain('only when your ticket asks for them');
    expect(text).not.toContain('You may also spawn follow-up specialist tickets');
  });
});

describe('planning, verification and repository rules (factory lessons)', () => {
  it('the planner checks existing tickets and lists Target Files', () => {
    const text = PERSONA_CATALOG.product_owner.systemPrompt;
    expect(text).toContain('check the existing open and done tickets');
    expect(text).toContain('never create a second ticket for a change one already covers');
    expect(text).toContain('`## Target Files`');
  });

  it('ui_ux verifies interaction and performance claims in a real browser', () => {
    expect(PERSONA_CATALOG.ui_ux.systemPrompt).toContain(
      'Verify any claim about interaction or performance (virtualised lists, scrolling, lazy loading, keyboard navigation) in that real browser, not only in happy-dom unit tests.',
    );
  });

  it('every persona, and every Claude system prompt, carries the repository rules', () => {
    for (const persona of Object.keys(PERSONA_CATALOG) as (keyof typeof PERSONA_CATALOG)[]) {
      if (persona === 'coder') continue; // no brief: the system prompt carries them
      expect(personaBrief(persona)?.rules).toContain(REPOSITORY_RULES);
    }
    expect(AUTONOMOUS_EXECUTION_POLICY).toContain(REPOSITORY_RULES);
    expect(REPOSITORY_RULES).toContain('Never `git add -f`');
    expect(REPOSITORY_RULES).toContain('Never write commit trailers');
    expect(REPOSITORY_RULES).toContain('false positive');
    const base = { runId: 'r1', hookToken: 'tok', coreUrl: 'http://core:7420' };
    for (const permissionMode of ['default', 'auto'] as const) {
      const spec = buildLaunchSpec({ ...base, permissionMode, prompt: 'x' });
      expect(spec.args[spec.args.indexOf('--append-system-prompt') + 1]).toContain(REPOSITORY_RULES);
    }
  });
});
