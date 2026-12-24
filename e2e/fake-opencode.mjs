#!/usr/bin/env node
/**
 * A stand-in for the OpenCode CLI: takes the configuration Emberline hands the real one, talks to
 * the model server it names, does what the model asks (one tool, `write`) and prints the events of
 * `opencode run --format json` (2.6). It sends every credential it finds in its environment that
 * the configuration names, and nothing else, as the real one does.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

if (process.argv.includes('--version')) {
  console.log('2.6.6');
  process.exit(0);
}
const config = JSON.parse(process.env.OPENCODE_CONFIG_CONTENT ?? '{}');
const args = process.argv.slice(2);
const prompt = readFileSync(0, 'utf8');
const [providerId, ...rest] = (args[args.indexOf('--model') + 1] ?? '').split('/');
const provider = config.providers[providerId];
const key = provider.settings.apiKey.replace(/^\{env:(.+)\}$/, (_, name) => process.env[name] ?? '');
// The last rule that fits decides, as in the real one.
const mayEdit =
  config.permissions.findLast((p) => p.action === 'edit' || p.action === '*')?.effect !== 'deny';
const emit = (type, more) => console.log(JSON.stringify({ type, timestamp: Date.now(), ...more }));

const messages = [{ role: 'user', content: prompt }];
for (;;) {
  emit('step_start', { part: { type: 'step-start' } });
  let answer;
  for (let attempt = 1; !answer; attempt++) {
    try {
      const response = await fetch(`${provider.settings.baseURL}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
        body: JSON.stringify({
          model: rest.join('/'),
          messages,
          ...(mayEdit ? { tools: [{ type: 'function', function: { name: 'write', parameters: {} } }] } : {}),
        }),
      });
      answer = await response.json();
      if (!response.ok) {
        emit('error', { error: { message: answer.error?.message ?? `HTTP ${response.status}` } });
        process.exit(1);
      }
    } catch (error) {
      emit('retry', {
        attempt,
        error: { type: 'provider.transport', message: error.cause?.code ?? error.message },
      });
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  const { message, finish_reason: reason } = answer.choices[0];
  messages.push(message);
  const [call] = message.tool_calls ?? [];
  if (call) {
    const input = JSON.parse(call.function.arguments);
    writeFileSync(input.path, input.content);
    const git = (...a) =>
      execFileSync('git', ['-c', 'user.email=agent@e2e', '-c', 'user.name=e2e agent', ...a], {
        stdio: 'ignore',
      });
    git('add', input.path);
    git('commit', '-q', '-m', `e2e: add ${input.path}`);
    emit('tool_use', {
      part: { id: call.id, tool: 'write', state: { status: 'completed', input, output: 'Wrote it' } },
    });
    messages.push({ role: 'tool', tool_call_id: call.id, content: 'Wrote it' });
  } else emit('text', { part: { text: message.content } });
  await new Promise((resolve) => setTimeout(resolve, 20));
  emit('step_finish', {
    part: {
      reason,
      tokens: {
        input: answer.usage.prompt_tokens,
        output: answer.usage.completion_tokens,
        reasoning: 0,
        cache: { read: 0, write: 0 },
      },
    },
  });
  if (!call) break;
}
