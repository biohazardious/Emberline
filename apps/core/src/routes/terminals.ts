import {
  CreateTerminalBody,
  type SessionInfo,
  type TerminalActivity,
  TerminalClientMessage,
  type TerminalInfo,
  TerminalKind,
  type TerminalServerMessage,
} from '@emberline/protocol';
import type { PtydClient } from '@emberline/ptyd/client';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { WebSocket } from 'ws';
import { RUNNER_BIN, SYSTEM_PATH } from '../command-exec.js';
import { projects } from '../db/schema.js';
import { notFound } from '../errors.js';
import { MODEL_PROBE_KIND } from '../models/discovery.js';
import { opsBridgeOf, type PtydBridge } from '../ptyd-bridge.js';
import type { CoreDeps } from '../server.js';
import { PRE_READY_CAP, sendBounded, TERMINAL_SEND_CAP } from './ws-send.js';

export const toTerminal = (s: SessionInfo): TerminalInfo => ({
  id: s.id,
  title: s.meta.title ?? [s.file, ...s.args].join(' '),
  kind: TerminalKind.safeParse(s.meta.kind).data ?? 'shell',
  projectId: s.meta.projectId ?? null,
  runId: s.meta.runId ?? null,
  status: s.status,
  exitCode: s.exitCode,
  createdAt: s.createdAt,
});

const COMMANDS = {
  shell: { file: '/bin/bash', args: ['-l'], label: 'Shell' },
  claude: { file: 'claude', args: [], label: 'Claude' },
} as const;

/**
 * Prints `idle` for a shell that waits at its prompt: bash itself, with no process under it. Read from
 * `/proc`, so it needs nothing in the image and sees a job in the background too.
 */
const IDLE_SCRIPT = `
[ -d "/proc/$1" ] || { echo idle; exit; }
read -r name < "/proc/$1/comm"
[ "$name" = bash ] || exit 0
grep -qs "^PPid:[[:space:]]*$1$" /proc/[0-9]*/status || echo idle`;

/** Whether ending the session would stop anything. Unknown counts as yes, so that a person is asked. */
async function isBusy(bridge: PtydBridge, id: string): Promise<boolean> {
  const session = (await bridge.get().list()).sessions.find((s) => s.id === id);
  if (!session) throw notFound('no such terminal');
  if (session.status === 'exited') return false;
  const result = await bridge
    .get()
    .exec({
      file: RUNNER_BIN.sh,
      args: ['-c', IDLE_SCRIPT, 'sh', String(session.pid)],
      cwd: '/',
      env: { PATH: SYSTEM_PATH },
      inheritEnv: false,
      timeoutMs: 5_000,
    })
    .catch(() => undefined);
  return result?.stdout.trim() !== 'idle';
}

/** The import clone sessions of the ops bridge; none while it cannot be reached. */
async function cloneSessions(ops: PtydBridge): Promise<SessionInfo[]> {
  try {
    return (await ops.get().list()).sessions.filter((s) => s.meta.kind === 'clone');
  } catch {
    return [];
  }
}

/**
 * The bridge a terminal is on: an import clone runs in the ops container, every other terminal in
 * the runner (ids are unique per bridge). `ops` is the runner's own bridge in the dev stack.
 */
export async function terminalBridge(id: string, runner: PtydBridge, ops: PtydBridge): Promise<PtydBridge> {
  if (ops === runner) return runner;
  return (await cloneSessions(ops)).some((s) => s.id === id) ? ops : runner;
}

export function registerTerminalRoutes(
  app: FastifyInstance,
  { db, config, ptyd, opsPtyd, runs }: CoreDeps,
): void {
  const ops = opsBridgeOf({ ptyd, opsPtyd });
  app.get('/api/terminals', async (): Promise<TerminalInfo[]> => {
    const { sessions } = await ptyd.get().list();
    const clones = ops === ptyd ? [] : await cloneSessions(ops);
    // A model-discovery probe is driven by core, not a person's terminal: typing into it would
    // reach the CLI mid-read.
    const shown = sessions.filter((s) => s.meta.kind !== MODEL_PROBE_KIND);
    return [...shown, ...clones].map(toTerminal).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  });

  app.post('/api/terminals', async (request, reply): Promise<TerminalInfo> => {
    const body = CreateTerminalBody.parse(request.body ?? {});
    let cwd = config.workspacesDir;
    let scope = 'workspaces';
    if (body.projectId) {
      const project = db.select().from(projects).where(eq(projects.id, body.projectId)).get();
      if (!project) throw notFound('no such project');
      cwd = project.path;
      scope = project.name;
    }
    const command = COMMANDS[body.kind];
    const session = await ptyd.get().spawn({
      file: command.file,
      args: [...command.args],
      cwd,
      // The person's own terminal, where any agent can be started or signed in.
      signIn: 'all',
      meta: {
        kind: body.kind,
        title: `${command.label} · ${scope}`,
        ...(body.projectId ? { projectId: body.projectId } : {}),
      },
    });
    reply.code(201);
    return toTerminal(session);
  });

  app.delete<{ Params: { id: string } }>('/api/terminals/:id', async (request) => {
    const bridge = await terminalBridge(request.params.id, ptyd, ops);
    runs.terminalClosing(request.params.id);
    await bridge.get().remove(request.params.id);
    return { ok: true };
  });

  app.get<{ Params: { id: string } }>(
    '/api/terminals/:id/activity',
    async ({ params: { id } }): Promise<TerminalActivity> => ({
      busy: await isBusy(await terminalBridge(id, ptyd, ops), id),
    }),
  );

  app.get<{ Params: { id: string } }>('/api/terminals/:id/ws', { websocket: true }, (socket, request) => {
    const id = request.params.id;
    const bridge = { openViewer: async () => (await terminalBridge(id, ptyd, ops)).openViewer() };
    attachTerminal(socket, id, bridge, (message) => request.log.warn(message));
  });
}

/** Who watches a session here, to tell the others when one of them changes its size. */
const viewers = new Map<string, Set<(cols: number, rows: number) => void>>();

/**
 * Pipes one browser WebSocket to one ptyd viewer connection.
 *
 * Listeners are attached synchronously (messages arriving during the async attach are queued),
 * and output that ptyd delivers right behind the attach response is held back until the
 * snapshot has been sent, so the browser always sees: snapshot, then output.
 */
export function attachTerminal(
  socket: WebSocket,
  sessionId: string,
  ptyd: Pick<PtydBridge, 'openViewer'>,
  warn: (m: string) => void,
) {
  let viewer: PtydClient | undefined;
  let closed = false;
  let ready = false;
  const queuedInput: TerminalClientMessage[] = [];
  const heldOutput: TerminalServerMessage[] = [];
  let heldBytes = 0;

  const send = (message: TerminalServerMessage) => sendBounded(socket, message, TERMINAL_SEND_CAP);
  // Holding is capped rather than trimmed: a trimmed stream would corrupt the screen, so past the
  // cap the socket is closed and the browser reconnects to a fresh snapshot.
  const overflow = () => {
    heldOutput.length = 0;
    queuedInput.length = 0;
    socket.close(1013, 'attach too slow');
  };
  const emit = (message: TerminalServerMessage) => {
    if (ready) return void send(message);
    if (closed) return;
    heldBytes += message.type === 'output' ? message.data.length : 64;
    if (heldBytes > PRE_READY_CAP) overflow();
    else heldOutput.push(message);
  };
  const resized = (cols: number, rows: number) => emit({ type: 'resized', cols, rows });
  const watching = viewers.get(sessionId) ?? new Set();
  viewers.set(sessionId, watching.add(resized));
  const apply = (message: TerminalClientMessage) => {
    if (!viewer) return;
    if (message.type === 'resize')
      for (const tell of watching) if (tell !== resized) tell(message.cols, message.rows);
    const op =
      message.type === 'input'
        ? viewer.write(sessionId, message.data)
        : viewer.resize(sessionId, message.cols, message.rows);
    op.catch(() => {
      // Session exited or was removed; the exit event / close tells the browser.
    });
  };

  socket.on('message', (raw) => {
    let parsed: TerminalClientMessage;
    try {
      parsed = TerminalClientMessage.parse(JSON.parse(String(raw)));
    } catch {
      return;
    }
    if (ready) return apply(parsed);
    if (closed) return;
    heldBytes += parsed.type === 'input' ? parsed.data.length : 64;
    if (heldBytes > PRE_READY_CAP) overflow();
    else queuedInput.push(parsed);
  });
  socket.on('close', () => {
    closed = true;
    watching.delete(resized);
    if (watching.size === 0 && viewers.get(sessionId) === watching) viewers.delete(sessionId);
    viewer?.close();
  });

  void (async () => {
    try {
      viewer = await ptyd.openViewer();
      viewer.on('output', (id, data) => id === sessionId && emit({ type: 'output', data }));
      viewer.on(
        'exit',
        (id, exitCode, signal) => id === sessionId && emit({ type: 'exit', exitCode, signal }),
      );
      viewer.on('close', () => !closed && socket.close(1011, 'runner disconnected'));

      const { session, snapshot } = await viewer.attach(sessionId);
      if (closed) {
        viewer.close();
        return;
      }
      send({
        type: 'snapshot',
        data: snapshot.data,
        cols: snapshot.cols,
        rows: snapshot.rows,
        status: session.status,
      });
      ready = true;
      for (const message of heldOutput.splice(0)) send(message);
      for (const message of queuedInput.splice(0)) apply(message);
    } catch (error) {
      const message = (error as Error).message;
      warn(`terminal ${sessionId}: ${message}`);
      send({ type: 'error', message });
      socket.close(1011, 'attach failed');
      viewer?.close();
    }
  })();
}
