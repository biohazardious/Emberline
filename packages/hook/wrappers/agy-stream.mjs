#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import readline from 'node:readline';

function sendHook(ev, payload) {
  try {
    const c = spawn('emberline-hook', [ev], { stdio: ['pipe', 'ignore', 'ignore'] });
    c.stdin.write(JSON.stringify(payload));
    c.stdin.end();
    c.unref();
  } catch {
    // ignore hook telemetry errors
  }
}

function summarize(p) {
  if (!p || typeof p !== 'object') return '';
  for (const k of ['CommandLine', 'TargetFile', 'AbsolutePath', 'Query', 'Pattern', 'SearchPath', 'Url']) {
    if (typeof p[k] === 'string' && p[k]) return p[k].slice(0, 120);
  }
  return Object.keys(p).length ? JSON.stringify(p).slice(0, 120) : '';
}

/** Emberline's MCP servers report their own calls; agy names a tool with its server, or passes the server along. */
const reportsItself = (name, params) =>
  /emberline|(^|[^a-z])browser_[a-z]/.test(`${name} ${params?.ServerName ?? ''} ${params?.ToolName ?? ''}`);

console.log('\x1b[1;36m🚀 Google Antigravity CLI (agy) — Starting Agent...\x1b[0m');
let last = Date.now();
let stepAt = Date.now();

const t = setInterval(() => {
  if (Date.now() - last >= 8000) {
    console.log(
      `\x1b[0;90m💭 Reasoning / executing step... (${Math.round((Date.now() - stepAt) / 1000)}s elapsed)\x1b[0m`,
    );
  }
}, 8000);
t.unref();

// The last error agy printed outside its events, until the agent works on.
let failure = '';

// What agy said since its last step: its answer, once the turn is over.
let answer = '';
const answerFile = process.env.EMBERLINE_ANSWER_FILE;

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  last = Date.now();
  const s = line.trim();
  if (!s) return;
  if (!s.startsWith('{')) {
    if (/^error:/i.test(s)) failure = s;
    // It was not allowed to do something, gave up without an answer, and still exits 0.
    if (/^agy: no output produced/i.test(s)) process.exitCode = 1;
    console.log(line);
    return;
  }
  try {
    const o = JSON.parse(s);
    if (o.event === 'init') {
      stepAt = Date.now();
      console.log(`\x1b[0;36m✓ Session ${(o.conversation_id || '').slice(0, 8)} connected\x1b[0m`);
    } else if (o.event === 'step_update' && o.step_update) {
      failure = '';
      const su = o.step_update;
      if (su.step_type === 'tool') {
        const tn = su.tool_name || su.tool_info?.name || 'tool';
        const sum = summarize(su.tool_info?.parameters);
        if (su.state === 'ACTIVE') {
          answer = '';
          stepAt = Date.now();
          console.log(`\x1b[1;34m🔧 [${tn}]\x1b[0m ${sum}`);
          if (!reportsItself(tn, su.tool_info?.parameters))
            sendHook('PreToolUse', {
              tool_name: tn,
              tool_input: su.tool_info?.parameters || {},
              message: sum ? `${tn}: ${sum}` : tn,
            });
        } else if (su.state === 'DONE') {
          stepAt = Date.now();
          console.log(
            `\x1b[0;32m  ✓ ${tn}${typeof su.duration_seconds === 'number' ? ` (${su.duration_seconds.toFixed(2)}s)` : ''}\x1b[0m`,
          );
          if (!reportsItself(tn, su.tool_info?.parameters))
            sendHook('PostToolUse', {
              tool_name: tn,
              message: sum ? `${tn}: ${sum}` : tn,
            });
        }
      } else if (su.step_type === 'agent_response') {
        if (su.text_delta) {
          process.stdout.write(su.text_delta);
          answer += su.text_delta;
        }
        if (su.state === 'DONE') {
          stepAt = Date.now();
          if (su.usage?.thinking_tokens && !su.text_delta) {
            console.log(`\x1b[0;90m  💭 Thought (${su.usage.thinking_tokens} tokens)\x1b[0m`);
          }
        }
      }
    } else if (o.event === 'result' && o.result) {
      console.log(`\n\x1b[1;32m✨ Turn ${o.result.status || 'DONE'}\x1b[0m`);
      if (answerFile && answer.trim()) writeFileSync(answerFile, answer.trim());
      // A run reports the end of its output, and agy lists all its models after the reason.
      if (failure && o.result.status === 'ERROR') console.log(failure);
    }
  } catch {
    console.log(line);
  }
});
