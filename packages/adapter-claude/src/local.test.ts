import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildLaunchSpec } from './launch.js';
import { buildSecondaryCliLaunchSpec } from './secondary.js';

const endpoint = {
  baseUrl: 'http://192.168.1.20:11434',
  key: 'the-servers-key',
  model: 'qwen3-coder:30b',
  contextTokens: 65_536,
};
const run = { runId: 'local-run', hookToken: 't', coreUrl: 'http://core:7420', prompt: 'do it' };

describe('Claude Code on a model server', () => {
  const spec = buildLaunchSpec({
    ...run,
    permissionMode: 'auto',
    local: { endpoint, configDir: '/logs/emberline-local' },
  });

  it('always sends the token of the server, so its login never goes there', () => {
    expect(spec.env).toMatchObject({
      ANTHROPIC_BASE_URL: endpoint.baseUrl,
      ANTHROPIC_AUTH_TOKEN: 'the-servers-key',
      ANTHROPIC_API_KEY: '',
      CLAUDE_CODE_OAUTH_TOKEN: '',
      CLAUDE_CONFIG_DIR: '/logs/emberline-local',
    });
  });

  it("knows the server's model by every name it has for one", () => {
    const settings = JSON.parse(spec.args[spec.args.indexOf('--settings') + 1]!) as { env: object };
    const models = Object.entries(spec.env).filter(([key]) => /MODEL$/.test(key));
    expect(models.length).toBeGreaterThanOrEqual(8);
    for (const [key, value] of models) {
      expect([key, value]).toEqual([key, endpoint.model]);
      // In the settings too, where a project's own settings cannot change it.
      expect(settings.env).toHaveProperty([key], endpoint.model);
    }
    expect(spec.args[spec.args.indexOf('--model') + 1]).toBe(endpoint.model);
    expect(JSON.stringify(spec.args)).not.toContain('the-servers-key');
  });

  it('changes nothing for a run on the subscription', () => {
    const plain = buildLaunchSpec({ ...run, model: 'opus' });
    expect(Object.keys(plain.env).filter((key) => /BASE_URL|AUTH_TOKEN|CONFIG_DIR|MODEL$/.test(key))).toEqual(
      [],
    );
    expect(plain.args.join(' ')).not.toContain('ANTHROPIC_');
  });
});

describe('Aider on a model server', () => {
  it('uses the server for each of its models and reads no settings of the user', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'aider-local-'));
    execFileSync('git', ['init', '-q', dir]);
    const fake = path.join(dir, 'aider');
    writeFileSync(
      fake,
      `#!/bin/sh\nfor a in "$@"; do echo "$a"; done > "${dir}/args"\nenv > "${dir}/env"\n`,
      {
        mode: 0o755,
      },
    );
    process.env.EMBERLINE_AIDER_COMMAND = fake;
    let spec;
    try {
      spec = buildSecondaryCliLaunchSpec({ ...run, agent: 'aider', endpoint });
    } finally {
      delete process.env.EMBERLINE_AIDER_COMMAND;
    }
    spawnSync(spec.file, spec.args, {
      cwd: dir,
      env: { PATH: process.env.PATH ?? '', HOME: dir, OPENAI_API_KEY: 'cloud-key', ...spec.env },
      timeout: 15_000,
    });
    const args = readFileSync(path.join(dir, 'args'), 'utf8').split('\n');
    const after = (flag: string) => args[args.indexOf(flag) + 1];
    for (const flag of ['--model', '--weak-model', '--editor-model'])
      expect(after(flag)).toBe('openai/qwen3-coder:30b');
    expect(after('--openai-api-base')).toBe('http://192.168.1.20:11434/v1');
    expect(after('--openai-api-key')).toBe('the-servers-key');
    expect(readFileSync(after('--config')!, 'utf8')).toBe('');
    expect(after('--config')).toContain('/.git/emberline-local/');
    expect(JSON.parse(readFileSync(after('--model-metadata-file')!, 'utf8'))).toHaveProperty(
      ['openai/qwen3-coder:30b', 'max_input_tokens'],
      65_536,
    );
    expect(readFileSync(path.join(dir, 'env'), 'utf8')).not.toContain('cloud-key');
  }, 20_000);
});
