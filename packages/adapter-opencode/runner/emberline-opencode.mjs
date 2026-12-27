#!/usr/bin/env node
/**
 * Runs one prompt with OpenCode and shows it in the run's terminal.
 *
 * Usage: emberline-opencode.mjs <opencode flags...>   (the prompt is $EMBERLINE_PROMPT)
 *
 * OpenCode prints one JSON object per event. They are printed here as a person reads them and added
 * to $EMBERLINE_OPENCODE_LOG, the session log Emberline reads a run's Activity, answer and tokens from.
 * OpenCode asks a server that is away again for ever; here it is given up after a few tries, so the
 * run waits in Emberline, where a person sees why, and its place on the server is free.
 */
import { spawn } from 'node:child_process';
import { appendFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';

const MAX_RETRIES = 4;
const prompt = process.env.EMBERLINE_PROMPT ?? '';
const log = process.env.EMBERLINE_OPENCODE_LOG;
const quiet = process.env.EMBERLINE_OPENCODE_ANSWER_ONLY === '1';
const command = process.env.EMBERLINE_OPENCODE_COMMAND || 'opencode';

const dim = (text) => `\x1b[2m${text}\x1b[0m`;
const red = (text) => `\x1b[31m${text}\x1b[0m`;
const say = (text) => {
  if (!quiet) process.stdout.write(`${text}\n`);
};
let logging = Boolean(log);
function keep(event) {
  if (!logging) return;
  try {
    appendFileSync(log, `${JSON.stringify(event)}\n`);
  } catch (error) {
    logging = false;
    say(dim(`The session log could not be written: ${error.message}`));
  }
}
if (log) {
  try {
    mkdirSync(path.dirname(log), { recursive: true });
  } catch {
    // The first line kept says so.
  }
}
keep({ type: 'prompt', timestamp: Date.now(), text: prompt });

const child = spawn(
  command,
  ['run', '--standalone', '--auto', '--format', 'json', ...process.argv.slice(2)],
  {
    stdio: ['pipe', 'pipe', 'inherit'],
  },
);
// It reads the prompt there. One that ends before it has says why itself.
child.stdin.on('error', () => {});
child.stdin.end(prompt);
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => child.kill(signal));

let failure = null;
let answer = '';
let stepAt = 0;
const total = { input: 0, output: 0, ms: 0 };

function show(event) {
  const part = event.part ?? {};
  switch (event.type) {
    case 'step_start':
      stepAt = event.timestamp;
      break;
    case 'text':
      answer = part.text ?? '';
      say(`\n${answer}`);
      break;
    case 'tool_use': {
      const input = part.state?.input ?? {};
      const what =
        input.command ?? input.path ?? input.filePath ?? input.pattern ?? input.url ?? input.description;
      const failed = part.state?.status === 'error';
      say(`${failed ? red('✗') : dim('•')} ${part.tool}${what ? ` ${String(what).split('\n')[0]}` : ''}`);
      if (failed && part.state.error) say(red(`  ${String(part.state.error).split('\n')[0]}`));
      break;
    }
    case 'step_finish': {
      const tokens = part.tokens ?? {};
      total.input += tokens.input ?? 0;
      total.output += (tokens.output ?? 0) + (tokens.reasoning ?? 0);
      if (stepAt) total.ms += Math.max(0, event.timestamp - stepAt);
      break;
    }
    case 'background_wait': {
      const jobs = (Array.isArray(event.jobs) ? event.jobs : []).map((job) => job?.title).filter(Boolean);
      if (jobs.length > 0) say(dim(`Waiting for a command that still runs: ${jobs.join(', ')}`));
      break;
    }
    case 'retry': {
      const why = event.error?.message ?? 'no answer';
      say(dim(`The model server did not answer (${why}). Trying again.`));
      if ((event.attempt ?? 0) > MAX_RETRIES) {
        failure = `Cannot reach the model server: ${why}`;
        child.kill('SIGTERM');
      }
      break;
    }
    case 'error':
      failure = event.error?.message ?? event.error?.data?.message ?? 'OpenCode reported an error';
      break;
  }
}

createInterface({ input: child.stdout }).on('line', (line) => {
  let event;
  try {
    event = JSON.parse(line);
  } catch {
    say(line);
    return;
  }
  if (!event || typeof event !== 'object') return;
  // How long the model wrote on this answer, for its speed.
  keep(event.type === 'step_finish' && stepAt ? { ...event, startedAt: stepAt } : event);
  show(event);
});

child.on('error', (error) => {
  failure =
    error.code === 'ENOENT'
      ? 'OpenCode is not installed. Install it in Settings, under Agents.'
      : error.message;
  finish(127);
});
child.on('close', (code) => finish(code ?? 1));

let finished = false;
function finish(code) {
  if (finished) return;
  finished = true;
  if (failure) {
    keep({ type: 'error', timestamp: Date.now(), error: { message: failure } });
    process.stderr.write(`${red(failure)}\n`);
    process.exitCode = code || 1;
    return;
  }
  if (quiet) process.stdout.write(answer);
  else if (total.output > 0) {
    const speed = total.ms > 0 ? `, ${Math.round((total.output * 1000) / total.ms)} tokens per second` : '';
    say(dim(`\n${total.input} tokens read, ${total.output} written${speed}`));
  }
  process.exitCode = code;
}
