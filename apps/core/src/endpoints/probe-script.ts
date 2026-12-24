/**
 * The connection test, run by the runner's node where the agents run (so it sees what they will see).
 * It reads its job from EMBERLINE_PROBE and prints one JSON object ({@link ProbeResult}). Plain
 * JavaScript in a string: it runs without Emberline's code. It never follows a redirect, and it
 * checks the address a name resolves to as it connects, so a name cannot lead it anywhere refused.
 */
export const PROBE_SCRIPT = String.raw`
const http = require('node:http'), https = require('node:https'), dns = require('node:dns'), net = require('node:net');
const job = JSON.parse(process.env.EMBERLINE_PROBE);
const blocked = new net.BlockList();
for (const [address, bits, family] of job.blockedNetworks) blocked.addSubnet(address, bits, family);
const plain = (ip) => (/^::ffff:\d+\.\d+\.\d+\.\d+$/i.test(ip) ? ip.slice(7) : ip);
const refuses = (ip) => blocked.check(plain(ip), net.isIP(plain(ip)) === 6 ? 'ipv6' : 'ipv4');
const fail = (code, message) => Object.assign(new Error(message || code), { code });
const lookup = (host, options, done) =>
  dns.lookup(host, { ...options, all: true }, (error, found) => {
    if (error) return done(error);
    if (found.some((a) => refuses(a.address))) return done(fail('EMBERLINE_REFUSED'));
    if (options.all) done(null, found);
    else done(null, found[0].address, found[0].family);
  });
function call(method, path, body, timeout) {
  return new Promise((resolve, reject) => {
    const url = new URL(job.baseUrl + path);
    const host = url.hostname.replace(/^\[|\]$/g, '');
    if (net.isIP(host) && refuses(host)) return reject(fail('EMBERLINE_REFUSED'));
    const headers = { accept: 'application/json' };
    if (body) headers['content-type'] = 'application/json';
    if (job.key) headers.authorization = 'Bearer ' + job.key;
    if (path === '/v1/messages') {
      headers['anthropic-version'] = '2023-06-01';
      if (job.key) headers['x-api-key'] = job.key;
    }
    const request = (url.protocol === 'https:' ? https : http).request(url, { method, headers, lookup, agent: false }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        text += chunk;
        if (text.length > 4000000) request.destroy(fail('EMBERLINE_TOO_LARGE'));
      });
      res.on('error', reject);
      res.on('end', () => {
        clearTimeout(timer);
        let json = null;
        try { json = JSON.parse(text); } catch {}
        resolve({ status: res.statusCode, text, json });
      });
    });
    const timer = setTimeout(() => request.destroy(fail('ETIMEDOUT')), timeout);
    request.on('error', (error) => { clearTimeout(timer); reject(error); });
    request.end(body ? JSON.stringify(body) : undefined);
  });
}
// The models that look at pictures, as far as the server says so.
const eyes = new Set();
const see = (name, can) => { if (name && can) eyes.add(name); };
const quiet = (promise) => promise.then((r) => (r.status === 200 ? r.json : null), () => null);
const count = (n) => (Number.isInteger(n) && n > 0 ? n : null);

// llama.cpp as a router: how it starts a model that is not loaded. More than one place shares the context.
function startsWith(m) {
  const args = m.status && Array.isArray(m.status.args) ? m.status.args : [];
  const after = (...names) => { const i = args.findIndex((a) => names.includes(a)); return i < 0 ? null : count(Number(args[i + 1])); };
  const places = args.includes('--kv-unified') ? 1 : after('--parallel', '-np') || 1;
  const size = after('--ctx-size', '-c');
  return size && Math.floor(size / places);
}

async function contexts(data) {
  const found = new Map();
  const set = (name, tokens, loaded) => { if (name && count(tokens)) found.set(name, { contextTokens: tokens, contextLoaded: loaded }); };
  if (job.kind === 'ollama') {
    for (const name of job.names.slice(0, 40)) {
      const shown = await quiet(call('POST', '/api/show', { model: name }, 5000));
      const info = shown && shown.model_info ? shown.model_info : {};
      const key = Object.keys(info).find((k) => k.endsWith('.context_length'));
      if (key) set(name, info[key], false);
      see(name, shown && Array.isArray(shown.capabilities) && shown.capabilities.includes('vision'));
    }
    const running = await quiet(call('GET', '/api/ps', null, 5000));
    for (const m of (running && running.models) || []) set(m.name || m.model, m.context_length, true);
  } else if (job.kind === 'lmstudio') {
    const list = await quiet(call('GET', '/api/v1/models', null, 5000));
    for (const m of (list && list.models) || []) {
      const loaded = m.loaded_instances && m.loaded_instances[0];
      const now = loaded && loaded.config && count(loaded.config.context_length);
      for (const name of [m.key, loaded && loaded.id]) {
        set(name, now || m.max_context_length, Boolean(now));
        see(name, m.capabilities && m.capabilities.vision === true);
      }
    }
  } else if (job.kind === 'llamacpp') {
    const props = await quiet(call('GET', '/props', null, 5000));
    const now = props && props.default_generation_settings && props.default_generation_settings.n_ctx;
    for (const m of data) {
      set(m.id, count(m.meta && m.meta.n_ctx) || now || startsWith(m), true);
      const args = m.status && Array.isArray(m.status.args) ? m.status.args : null;
      const kinds = m.architecture && m.architecture.input_modalities;
      see(m.id, (Array.isArray(kinds) && kinds.includes('image'))
        || (args ? args.some((a) => ['--mmproj', '-mm', '--mmproj-url', '-mmu'].includes(a))
          : data.length === 1 && Boolean(props && props.modalities && props.modalities.vision)));
    }
  }
  return found;
}

const paths = { chat: '/v1/chat/completions', responses: '/v1/responses', messages: '/v1/messages' };
async function offers(api) {
  // An empty request costs no work: a server that has the API says what is missing from it.
  const answer = await call('POST', paths[api], {}, 8000).catch(() => null);
  if (!answer || /unexpected endpoint/i.test(answer.text)) return false;
  if (answer.status === 404) return Boolean(answer.json && /model/i.test(answer.text));
  return answer.status !== 405 && answer.status !== 501;
}

const ask = 'Read the file README.md with the read_file tool. Call the tool now; do not answer in words.';
const schema = { type: 'object', properties: { path: { type: 'string', description: 'The file to read' } }, required: ['path'] };
const about = { name: 'read_file', description: 'Reads a file and returns its text' };
const requests = {
  chat: (model) => ({ model, messages: [{ role: 'user', content: ask }], tools: [{ type: 'function', function: { ...about, parameters: schema } }], max_tokens: 2048, stream: false }),
  responses: (model) => ({ model, input: ask, tools: [{ type: 'function', ...about, parameters: schema }], max_output_tokens: 2048, stream: false }),
  messages: (model) => ({ model, messages: [{ role: 'user', content: ask }], tools: [{ ...about, input_schema: schema }], max_tokens: 2048, stream: false }),
};
const called = {
  chat: (j) => Boolean(j.choices && j.choices[0] && j.choices[0].message && (j.choices[0].message.tool_calls || []).length),
  responses: (j) => (j.output || []).some((o) => o.type === 'function_call'),
  messages: (j) => (j.content || []).some((c) => c.type === 'tool_use'),
};
async function toolTest(model, apis) {
  const ok = [];
  let detail = null;
  for (const api of apis) {
    const answer = await call('POST', paths[api], requests[api](model), job.toolTimeoutMs).catch((e) => ({ status: 0, text: e.code || e.message, json: null }));
    if (answer.status === 200 && answer.json && called[api](answer.json)) ok.push(api);
    else if (answer.status !== 200 && !detail) detail = (answer.status || '') + ' ' + answer.text.slice(0, 300);
  }
  return { ok, detail };
}

(async () => {
  const out = { reachable: false, code: null, status: null, apis: [], models: [], tools: null };
  try {
    const list = await call('GET', '/v1/models', null, 8000);
    out.status = list.status;
    const data = list.json && Array.isArray(list.json.data) ? list.json.data : null;
    if (list.status !== 200 || !data) out.code = list.status >= 300 && list.status < 400 ? 'EMBERLINE_REDIRECT' : 'EMBERLINE_NOT_A_MODEL_SERVER';
    else {
      out.reachable = true;
      if (!job.pingOnly) {
        job.names = data.map((m) => m.id).filter((id) => typeof id === 'string');
        for (const api of Object.keys(paths)) if (await offers(api)) out.apis.push(api);
        if (job.model) out.tools = await toolTest(job.model, out.apis);
        // The tool test may have loaded a model, and a server knows more about a loaded one.
        const again = job.model ? await quiet(call('GET', '/v1/models', null, 8000)) : null;
        const models = again && Array.isArray(again.data) ? again.data : data;
        const found = await contexts(models);
        out.models = models.filter((m) => typeof m.id === 'string').map((m) => ({
          name: m.id,
          ...(eyes.has(m.id) ? { vision: true } : {}),
          ...(found.get(m.id) || {
            contextTokens: count(m.max_model_len) || count(m.meta && m.meta.n_ctx_train),
            contextLoaded: Boolean(count(m.max_model_len)),
          }),
        }));
      }
    }
  } catch (error) {
    out.code = error.code || String(error.message || error);
  }
  process.stdout.write(JSON.stringify(out));
})();
`;
