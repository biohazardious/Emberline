#!/usr/bin/env node
/**
 * Runs one `codex exec` and tells Emberline what it does.
 *
 * Usage: emberline-codex.mjs <codex command and flags...>
 *
 * With `--json` Codex prints one JSON object per event. They are printed here as a person reads them,
 * and each command, edit, search and tool call goes to Emberline as a hook, with how it ended, for the
 * run's Activity. The hooks are sent one after another, so that Emberline sees them in order. The last
 * answer is left to the `Stop` hook of the script this runs in.
 */
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

const [HOOK, ...HOOK_ARGS] = (process.env.EMBERLINE_STEP_HOOK || 'emberline-hook').trim().split(/\s+/);
const HOOK_TIMEOUT_MS = 5_000;
/** The end of a command's output says how it went; core keeps no more of it. */
const OUTPUT_MAX = 2_000;
const MESSAGE_MAX = 4_000;
const SHOWN_LINES = 12;

const dim = (text) => `\x1b[2m${text}\x1b[0m`;
const red = (text) => `\x1b[31m${text}\x1b[0m`;
const say = (text) => process.stdout.write(`${text}\n`);
const str = (value) => (typeof value === 'string' ? value : '');
const tail = (text, max) => (text.length > max ? `…${text.slice(1 - max)}` : text);

let sending = Promise.resolve();
function hook(event, payload) {
  sending = sending.then(
    () =>
      new Promise((resolve) => {
        const child = spawn(HOOK, [...HOOK_ARGS, event], { stdio: ['pipe', 'ignore', 'ignore'] });
        const timer = setTimeout(() => child.kill(), HOOK_TIMEOUT_MS);
        const done = () => {
          clearTimeout(timer);
          resolve();
        };
        child.on('error', done);
        child.on('close', done);
        child.stdin.on('error', () => {});
        child.stdin.end(JSON.stringify(payload));
      }),
  );
}

/** The command itself: Codex hands each one to a shell. */
function commandOf(raw) {
  const [, quote, inner] = /^\S*sh -l?c (['"])([\s\S]*)\1$/.exec(raw) ?? [];
  if (!quote) return raw.replace(/^\S*sh -l?c /, '');
  return quote === "'" ? inner.replaceAll(`'\\''`, "'") : inner.replace(/\\(["\\$`])/g, '$1');
}

/** What an item does, one entry per step; empty for an item that is no step of its own. */
function stepsOf(item) {
  switch (item.type) {
    case 'command_execution': {
      const command = commandOf(str(item.command));
      return [{ tool: 'Bash', about: command, input: { command } }];
    }
    case 'file_change':
      return (Array.isArray(item.changes) ? item.changes : []).map((change) => ({
        tool: 'Edit',
        about: str(change?.path),
      }));
    case 'web_search':
      return [{ tool: 'WebSearch', about: str(item.query) }];
    case 'mcp_tool_call':
      // Emberline's own servers report their calls themselves.
      if (/emberline/.test(str(item.server))) return [];
      return [{ tool: `mcp__${str(item.server)}__${str(item.tool)}`, about: '' }];
    case 'tool_call':
      // The tool commands and edits run in; those have items of their own.
      return ['', 'exec', 'wait'].includes(str(item.tool)) ? [] : [{ tool: item.tool, about: '' }];
    default:
      return [];
  }
}

/** The agent's words so far: words between two steps once another step follows, the answer if none does. */
let words = '';
const started = new Set();

function start(item) {
  const steps = stepsOf(item);
  if (steps.length === 0 || started.has(item.id)) return;
  started.add(item.id);
  if (words) hook('AgentMessage', { message: words.slice(0, MESSAGE_MAX) });
  words = '';
  for (const { tool, about, input } of steps) {
    say(`${dim('•')} ${tool === 'Bash' ? '$' : tool}${about ? ` ${about}` : ''}`);
    hook('PreToolUse', {
      tool_name: tool,
      message: about ? `${tool}: ${about}` : tool,
      ...(input ? { tool_input: input } : {}),
    });
  }
}

function complete(item) {
  if (item.type === 'agent_message') {
    const text = str(item.text).trim();
    if (!text) return;
    say(`\n${text}\n`);
    words = words ? `${words}\n\n${text}` : text;
    return;
  }
  if (item.type === 'error') return say(dim(str(item.message)));
  // Codex tells of a search only once it is done.
  start(item);
  const failed = item.status === 'failed' || item.status === 'declined';
  const output = str(item.aggregated_output).trimEnd() || str(item.error?.message);
  if (output) {
    const lines = output.split('\n');
    if (lines.length > SHOWN_LINES) say(dim(`  … ${lines.length - SHOWN_LINES} lines before`));
    for (const line of lines.slice(-SHOWN_LINES)) say(`  ${line}`);
  }
  if (failed) say(red(`✗ ${typeof item.exit_code === 'number' ? `exit code ${item.exit_code}` : 'failed'}`));
  for (const { tool, about } of stepsOf(item))
    hook('PostToolUse', {
      tool_name: tool,
      message: about ? `${tool}: ${about}` : tool,
      ...(failed ? { tool_failed: true } : {}),
      ...(output ? { tool_output: tail(output, OUTPUT_MAX) } : {}),
    });
}

let failure = '';
let notice = '';
function show(event) {
  const item = event.item ?? {};
  if (event.type === 'item.started') start(item);
  else if (event.type === 'item.completed') complete(item);
  else if (event.type === 'turn.failed') failure = str(event.error?.message);
  else if (event.type === 'error') {
    notice = str(event.message);
    say(dim(notice));
  } else if (event.type === 'turn.completed' && event.usage) {
    notice = '';
    const { input_tokens: read = 0, output_tokens: written = 0 } = event.usage;
    say(dim(`${read} tokens read, ${written} written`));
  }
}

const [command, ...args] = process.argv.slice(2);
const child = spawn(command, args, { stdio: ['inherit', 'pipe', 'inherit'] });
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => child.kill(signal));

const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
lines.on('line', (line) => {
  let event;
  try {
    event = JSON.parse(line);
  } catch {
    // Not an event: it is shown as it is.
  }
  if (event && typeof event === 'object') show(event);
  else say(line);
});
const read = new Promise((resolve) => lines.on('close', resolve));

let finished = false;
async function finish(code) {
  if (finished) return;
  finished = true;
  await sending;
  // The end of the output is what a failed run reports, in the words Codex uses without `--json`.
  if (code !== 0 && (failure || notice)) say(`ERROR: ${failure || notice}`);
  process.exitCode = code;
}
child.on('error', (error) => {
  failure = error.message;
  void finish(error.code === 'ENOENT' ? 127 : 1);
});
child.on('close', (code) => void read.then(() => finish(code ?? 1)));
