#!/usr/bin/env node
/**
 * emberline-hook <EventName>
 *
 * Invoked by Claude Code for each configured hook. Reads the JSON payload from stdin and
 * forwards it to core. It must never block or break the agent: every failure is swallowed
 * and the process always exits 0 quickly.
 *
 * Env:
 *   EMBERLINE_RUN_ID    run this Claude session belongs to (required, else no-op)
 *   EMBERLINE_CORE_URL  core base URL, default http://127.0.0.1:7420
 *   EMBERLINE_HOOK_TOKEN shared secret sent as a bearer token
 */
import { spawn } from 'node:child_process';
import { HookEnvelope, HookEventName, HookPayload } from '@emberline/protocol';

const TIMEOUT_MS = 2_000;
/**
 * What tells that the agent got a prompt, or that it waits. Lost while core restarts, the run would
 * show the wrong state until the stall watchdog, so these are sent again until core answers.
 */
const SENT_AGAIN = new Set<HookEventName>(['UserPromptSubmit', 'Stop', 'StopFailure', 'Notification']);
const LATER = '--later';
const LATER_EVERY_MS = 3_000;
/** Longer than an update or a restore of core takes. */
const LATER_FOR_MS = 15 * 60_000;

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

async function readEvent(): Promise<HookEnvelope | undefined> {
  const runId = process.env.EMBERLINE_RUN_ID;
  const event = HookEventName.safeParse(process.argv[2]);
  if (!runId || !event.success) return undefined;

  const raw = await readStdin();
  let json: unknown = {};
  try {
    json = raw.trim() ? JSON.parse(raw) : {};
  } catch {
    json = { unparsed: raw.slice(0, 10_000) };
  }
  const payload = HookPayload.safeParse(json);

  return {
    runId,
    event: event.data,
    receivedAt: new Date().toISOString(),
    payload: payload.success ? payload.data : {},
  };
}

async function main(): Promise<void> {
  const later = process.argv[2] === LATER;
  const envelope = later ? HookEnvelope.parse(JSON.parse(await readStdin())) : await readEvent();
  if (!envelope) return;

  const base = process.env.EMBERLINE_CORE_URL ?? 'http://127.0.0.1:7420';
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (process.env.EMBERLINE_HOOK_TOKEN) headers.authorization = `Bearer ${process.env.EMBERLINE_HOOK_TOKEN}`;

  const send = (body: HookEnvelope) =>
    fetch(new URL('/api/internal/hooks', base), {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }).then(
      (res) => res.status < 500,
      () => false,
    );

  if (!later) {
    if (!(await send(envelope)) && SENT_AGAIN.has(envelope.event)) await sendLater(envelope);
    return;
  }
  for (const until = Date.now() + LATER_FOR_MS; Date.now() < until;) {
    await new Promise((resolve) => setTimeout(resolve, LATER_EVERY_MS));
    if (await send({ ...envelope, late: true })) return;
  }
}

/** Hands the event to a process of its own, for the agent waits for this one. */
function sendLater(envelope: HookEnvelope): Promise<void> {
  const child = spawn(process.execPath, [...process.execArgv, process.argv[1]!, LATER], {
    detached: true,
    stdio: ['pipe', 'ignore', 'ignore'],
  });
  child.unref();
  return new Promise((resolve) => {
    child.on('error', () => resolve());
    child.stdin.on('error', () => resolve());
    child.stdin.end(JSON.stringify(envelope), () => resolve());
  });
}

main()
  .catch(() => {
    // Intentionally ignored: hook failures must not affect the agent.
  })
  .finally(() => process.exit(0));
