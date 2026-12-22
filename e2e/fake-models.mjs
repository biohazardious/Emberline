#!/usr/bin/env node
/**
 * A model server for the tests: it answers like Ollama (its own lists and the chat, responses and
 * messages APIs) and records every request with its headers, so a test can prove what an agent sent.
 *
 * `GET /_e2e/requests` returns the record, `POST /_e2e/mode {"down":true}` makes it stop answering.
 */
import http from 'node:http';
import { pathToFileURL } from 'node:url';

export const MODEL = 'qwen3-coder:30b';
/** Answers, but never calls a tool. */
export const WEAK_MODEL = 'tiny:1b';
const CONTEXT = { [MODEL]: 65_536, [WEAK_MODEL]: 8_192 };

/** What the model says to a question that asks for JSON: enough for each schema Emberline uses. */
const JSON_ANSWER = JSON.stringify({
  answer: 'Use the local answer.',
  verdict: 'PASS',
  score: 90,
  summary: 'Reviewed on your own server.',
  issues: [],
  bump: 'minor',
  notes: 'Written on your own server.',
});

const textOf = (content) =>
  typeof content === 'string' ? content : (content ?? []).map((part) => part.text ?? '').join('');

function reply(url, body) {
  const messages = body.messages ?? [{ role: 'user', content: body.input ?? '' }];
  const prompt = messages.map((m) => textOf(m.content)).join('\n');
  const names = (body.tools ?? []).map((t) => t.function?.name ?? t.name);
  const usedTool = messages.some((m) => m.role === 'tool');
  const call =
    body.model === WEAK_MODEL || usedTool
      ? null
      : names.includes('read_file')
        ? { name: 'read_file', args: { path: 'README.md' } }
        : names.includes('write') && prompt.includes('[e2e:work]')
          ? { name: 'write', args: { path: 'local.txt', content: 'made on your own server\n' } }
          : null;
  const text = /JSON schema/.test(prompt) ? JSON_ANSWER : 'Done on your own server.';
  const args = call && JSON.stringify(call.args);
  if (url === '/v1/responses')
    return {
      id: 'resp_1',
      object: 'response',
      output: call
        ? [{ type: 'function_call', call_id: 'call_1', name: call.name, arguments: args }]
        : [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }],
    };
  if (url === '/v1/messages')
    return {
      id: 'msg_1',
      type: 'message',
      role: 'assistant',
      content: call
        ? [{ type: 'tool_use', id: 'call_1', name: call.name, input: call.args }]
        : [{ type: 'text', text }],
    };
  return {
    id: 'chat_1',
    object: 'chat.completion',
    model: body.model,
    choices: [
      {
        index: 0,
        finish_reason: call ? 'tool_calls' : 'stop',
        message: call
          ? {
              role: 'assistant',
              content: null,
              tool_calls: [
                { id: 'call_1', type: 'function', function: { name: call.name, arguments: args } },
              ],
            }
          : { role: 'assistant', content: text },
      },
    ],
    usage: { prompt_tokens: 400, completion_tokens: 50, total_tokens: 450 },
  };
}

/** Starts the server; `key` makes it refuse requests without that key. */
export async function startModelServer({ port = 0, host = '127.0.0.1', key = null } = {}) {
  const requests = [];
  const mode = { down: false, delayMs: 0 };
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => (raw += chunk));
    req.on('end', async () => {
      let body = {};
      try {
        body = JSON.parse(raw);
      } catch {
        // Not every request has a body.
      }
      const send = (status, value) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(value));
      };
      if (req.url === '/_e2e/requests') return send(200, requests);
      if (req.url === '/_e2e/mode') return send(200, Object.assign(mode, body));
      if (mode.down) return req.socket.destroy();
      requests.push({ method: req.method, url: req.url, headers: req.headers, body });
      if (key && req.headers.authorization !== `Bearer ${key}` && req.headers['x-api-key'] !== key)
        return send(401, { error: { message: 'wrong key' } });
      if (req.url === '/v1/models')
        return send(200, {
          object: 'list',
          data: Object.keys(CONTEXT).map((id) => ({ id, object: 'model' })),
        });
      if (req.url === '/api/show')
        return send(200, { model_info: { 'qwen3.context_length': CONTEXT[body.model] } });
      if (req.url === '/api/ps') return send(200, { models: [] });
      if (!/^\/v1\/(chat\/completions|responses|messages)$/.test(req.url ?? ''))
        return send(404, { error: 'not found' });
      if (!body.model) return send(400, { error: { message: 'model is required' } });
      if (mode.delayMs) await new Promise((resolve) => setTimeout(resolve, mode.delayMs));
      send(200, reply(req.url, body));
    });
  });
  await new Promise((resolve) => server.listen(port, host, resolve));
  return {
    url: `http://${host}:${server.address().port}`,
    requests,
    mode,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(resolve);
      }),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { url } = await startModelServer({
    port: Number(process.env.FAKE_MODELS_PORT ?? 11434),
    host: '0.0.0.0',
    key: process.env.FAKE_MODELS_KEY || null,
  });
  console.log(`fake model server on ${url}`);
}
