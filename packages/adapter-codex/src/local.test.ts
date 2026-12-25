import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { buildCodexLaunchSpec } from './index.js';

it('Codex on a model server has a home without a login, and the server for every model', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'codex-local-'));
  execFileSync('git', ['init', '-q', dir]);
  const fake = path.join(dir, 'codex');
  writeFileSync(fake, `#!/bin/sh\nfor a in "$@"; do echo "$a"; done > "${dir}/args"\nenv > "${dir}/env"\n`, {
    mode: 0o755,
  });
  const spec = buildCodexLaunchSpec({
    runId: 'codex-local-run',
    hookToken: 't',
    coreUrl: 'http://core:7420',
    prompt: 'do it',
    command: fake,
    endpoint: {
      baseUrl: 'http://192.168.1.20:11434',
      key: 'the-servers-key',
      model: 'qwen3-coder:30b',
      contextTokens: 65_536,
    },
  });
  spawnSync(spec.file, spec.args, {
    cwd: dir,
    env: {
      PATH: `${path.resolve(import.meta.dirname, '../../hook/wrappers')}:${process.env.PATH}`,
      HOME: dir,
      OPENAI_API_KEY: 'cloud-key',
      ...spec.env,
    },
    timeout: 15_000,
  });
  const args = readFileSync(path.join(dir, 'args'), 'utf8').split('\n');
  expect(args).toEqual(
    expect.arrayContaining([
      'model_provider="emberline"',
      'model_providers.emberline.base_url="http://192.168.1.20:11434/v1"',
      'model_providers.emberline.wire_api="responses"',
      'review_model="qwen3-coder:30b"',
      'model_context_window=65536',
    ]),
  );
  expect(args[args.indexOf('--model') + 1]).toBe('qwen3-coder:30b');
  const env = readFileSync(path.join(dir, 'env'), 'utf8');
  expect(env).toMatch(/^CODEX_HOME=.*\/\.git\/emberline-local\/codex$/m);
  expect(env).toMatch(/^EMBERLINE_LOCAL_KEY=the-servers-key$/m);
  expect(env).not.toContain('cloud-key');
}, 20_000);
