/**
 * ptyd RPC protocol.
 *
 * Transport: Unix domain socket, each message is a 4-byte big-endian length prefix
 * followed by a UTF-8 JSON payload (see `apps/ptyd/src/framing.ts`).
 *
 * Client -> server: {@link PtydRequest}
 * Server -> client: {@link PtydResponse} (one per request) and {@link PtydEvent} (pushed).
 */
import { z } from 'zod';

export const SessionId = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9._-]+$/, 'session id may only contain letters, digits, ".", "_" and "-"');

const Cols = z.number().int().min(2).max(1000);
const Rows = z.number().int().min(2).max(500);
const StringMap = z.record(z.string(), z.string());

export const SessionInfo = z.object({
  id: SessionId,
  pid: z.number().int(),
  file: z.string(),
  args: z.array(z.string()),
  cwd: z.string(),
  cols: z.number().int(),
  rows: z.number().int(),
  createdAt: z.string(),
  status: z.enum(['running', 'exited']),
  exitCode: z.number().int().nullable(),
  signal: z.number().int().nullable(),
  /** Opaque labels set by the caller (e.g. run id). ptyd never interprets them. */
  meta: StringMap,
});
export type SessionInfo = z.infer<typeof SessionInfo>;

export const ScreenSnapshot = z.object({
  /** Serialized terminal state (ANSI sequences) that recreates the screen when written to xterm.js. */
  data: z.string(),
  cols: z.number().int(),
  rows: z.number().int(),
});
export type ScreenSnapshot = z.infer<typeof ScreenSnapshot>;

/**
 * Bumped whenever ptyd gains or changes a method. Core reads it on connect (`hello`) and refuses
 * features the runner does not have yet, instead of failing with an unknown-method error.
 * 1: sessions only · 2: `exec` + `hello` · 3: `exec` with `execId` + `execCancel` · 4: `inheritEnv`
 * on `spawn` and `exec`, and `hello` reports `ptraceScope` · 5: `hello` reports `mode` and `secured`
 * instead of `lock`, `runAs` on `spawn` and `exec` · 6: `confine` on `spawn` and `exec`, and `hello`
 * reports `confines` · 7: `closed` in `confine` · 8: `setCertificates` · 9: `setPreviewGate` and `allowPreviews`
 * · 10: `programs` on `exec`.
 */
export const PTYD_PROTOCOL_VERSION = 10;
/**
 * The oldest runner protocol core works with. A runner below it is refused, fail closed: core starts
 * no agent and runs no command in it, only reads `hello` and what already runs. Runners before 5 run
 * ptyd as the agents' own user, so an agent could take it over or stand in for its socket.
 */
export const PTYD_MIN_PROTOCOL_VERSION = 5;

/**
 * `runner`: the agents' container; ptyd starts sessions and commands as the agents' user. `ops`: the
 * container for core's own commands, which agents cannot reach at all.
 */
export const PtydMode = z.enum(['runner', 'ops']);
export type PtydMode = z.infer<typeof PtydMode>;

/**
 * A service user of the runner a `spawn` or `exec` may run as instead of the agents' user (only the
 * browser daemon's). Runner mode only, and only the users the runner names.
 */
const RunAs = z.enum(['browser']);

const AbsolutePath = z.string().startsWith('/');

/**
 * Keeps a process, and all it starts, to some folders of `root` (the workspaces folder): it may change
 * what is in `write`, read what is in `read`, and open nothing else in `root`. The rest of the file
 * system stays as it is, but for `closed`: folders outside `root` it may open nothing in, except what
 * `write` or `read` names there. Every other folder must exist.
 */
export const Confine = z.object({
  root: AbsolutePath,
  write: z.array(AbsolutePath),
  read: z.array(AbsolutePath),
  closed: z.array(AbsolutePath).optional(),
});
export type Confine = z.infer<typeof Confine>;

/** Per stream; keeps a base64 stdout plus stderr inside one 16 MiB frame. */
export const MAX_EXEC_OUTPUT_BYTES = 8 * 1024 * 1024;

const Empty = z.object({});

export const PreviewGateSettings = z.object({
  first: z.number().int().min(1).max(65_535),
  last: z.number().int().min(1).max(65_535),
  offset: z.number().int().positive(),
  /** Where the ports of container previews are, on the compose network; null without an engine. */
  engineHost: z.string().nullable(),
  /** What scrypt made of the password with this salt, both in base64. */
  salt: z.string().min(1),
  key: z.string().min(1),
  /** The page that asks for the password, in the person's language. */
  language: z.string(),
  texts: z.object({
    title: z.string(),
    ask: z.string(),
    open: z.string(),
    wrong: z.string(),
    busy: z.string(),
    framed: z.string(),
    nothing: z.string(),
  }),
});
export type PreviewGateSettings = z.infer<typeof PreviewGateSettings>;
const BySession = z.object({ sessionId: SessionId });

export const ptydMethods = {
  spawn: {
    params: z.object({
      id: SessionId.optional(),
      file: z.string().min(1),
      args: z.array(z.string()).default([]),
      cwd: z.string().min(1),
      /** Merged over a minimal base environment; ptyd does not leak its own environment. */
      env: StringMap.default({}),
      /**
       * false: the process gets only `env` (and TERM/COLORTERM), none of ptyd's base environment but the
       * variables that name the certificates of `setCertificates`.
       */
      inheritEnv: z.boolean().default(true),
      cols: Cols.default(120),
      rows: Rows.default(32),
      meta: StringMap.default({}),
      /** Absent: the agents' user. */
      runAs: RunAs.optional(),
      /** Runner mode only. Absent: not confined. */
      confine: Confine.optional(),
    }),
    result: SessionInfo,
  },
  /** Protocol handshake; ptyd builds older than version 2 reject it as an unknown method. */
  hello: {
    params: Empty,
    result: z.object({
      protocolVersion: z.number().int(),
      /**
       * The runner host's `kernel.yama.ptrace_scope` (0: any process may trace another of its user,
       * so agents could take over ptyd; 1 and up: only its own descendants); null: the kernel has no
       * Yama. Absent from a runner before protocol 4.
       */
      ptraceScope: z.number().int().nullable().optional(),
      /** Absent from a ptyd before protocol 5. */
      mode: PtydMode.optional(),
      /**
       * Whether agents cannot reach ptyd: always true in `ops` mode. A runner is secured when it runs
       * as a user of its own, starts every session and command as the agents' user, and its socket's
       * directory is its own and writable by it alone. False in the dev stack, whose ptyd runs as the
       * agents' user. Absent from a ptyd before protocol 5.
       */
      secured: z.boolean().optional(),
      /**
       * Runner mode: whether `confine` takes effect. False when the host's kernel has no Landlock, or
       * one too old: such a process starts all the same, not confined. Absent from a ptyd before
       * protocol 6, which ignores `confine`, and from an `ops` one.
       */
      confines: z.boolean().optional(),
    }),
  },
  list: { params: Empty, result: z.object({ sessions: z.array(SessionInfo) }) },
  attach: {
    params: BySession,
    result: z.object({ session: SessionInfo, snapshot: ScreenSnapshot }),
  },
  detach: { params: BySession, result: Empty },
  write: { params: BySession.extend({ data: z.string() }), result: Empty },
  resize: { params: BySession.extend({ cols: Cols, rows: Rows }), result: Empty },
  snapshot: {
    params: BySession.extend({ scrollback: z.number().int().min(0).max(100_000).optional() }),
    result: ScreenSnapshot,
  },
  kill: { params: BySession.extend({ signal: z.string().optional() }), result: Empty },
  /** Kills the process if still running and forgets the session. */
  remove: { params: BySession, result: Empty },
  /**
   * Runs a command to completion without a terminal (git, builds) and returns its output. A
   * non-zero exit is a normal result, not an error. Output beyond `maxOutputBytes` is dropped and
   * flagged as `truncated`; the process is killed after `timeoutMs`.
   */
  exec: {
    params: z.object({
      file: z.string().min(1),
      args: z.array(z.string()).default([]),
      cwd: z.string().min(1),
      /** Merged over the same minimal base environment as `spawn`. */
      env: StringMap.default({}),
      /**
       * false: the process gets only `env` (core's own commands), none of ptyd's base environment but
       * the variables that name the certificates of `setCertificates`.
       */
      inheritEnv: z.boolean().default(true),
      timeoutMs: z
        .number()
        .int()
        .min(1)
        .max(60 * 60_000)
        .default(60_000),
      maxOutputBytes: z.number().int().min(1).max(MAX_EXEC_OUTPUT_BYTES).default(MAX_EXEC_OUTPUT_BYTES),
      /** `base64` for binary stdout (e.g. `git show <blob>`); stderr is always UTF-8. */
      encoding: z.enum(['utf8', 'base64']).default('utf8'),
      /** Caller-chosen id that `execCancel` can stop this command by (unique while it runs). */
      execId: z.string().min(1).max(128).optional(),
      /** Absent: the agents' user. */
      runAs: RunAs.optional(),
      /** Runner mode only. Absent: not confined. */
      confine: Confine.optional(),
      /**
       * Ops mode only: the programs, or folders of them, that the command and all it starts may run,
       * with nothing else in the container. Where the kernel has no Landlock it takes no effect.
       */
      programs: z.array(z.string().startsWith('/')).min(1).max(16).optional(),
    }),
    result: z.object({
      exitCode: z.number().int().nullable(),
      signal: z.string().nullable(),
      stdout: z.string(),
      stderr: z.string(),
      timedOut: z.boolean(),
      truncated: z.boolean(),
      /** Stopped by `execCancel` (its process group was killed). */
      cancelled: z.boolean().optional(),
    }),
  },
  /** Kills the process group of a running `exec` started with this `execId`; false when none runs. */
  execCancel: {
    params: z.object({ execId: z.string().min(1).max(128) }),
    result: z.object({ cancelled: z.boolean() }),
  },
  /**
   * The certificate authorities a person added, as PEM one after the other (empty: none): everything
   * started from now on trusts them besides the system's. Kept until ptyd ends, so core sends them on
   * every connection.
   */
  setCertificates: { params: z.object({ pem: z.string() }), result: Empty },
  /**
   * The password in front of the previews; null: none. ptyd then holds the ports from `first` to `last`
   * and passes on to the app, `offset` ports higher. `open`: ports another program holds. Runner mode
   * only, and kept until ptyd ends, so core sends it on every connection.
   */
  setPreviewGate: {
    params: z.object({ gate: PreviewGateSettings.nullable() }),
    result: z.object({ open: z.array(z.number().int()) }),
  },
  /** Someone at this address is signed in to Emberline: no password there for an hour. */
  allowPreviews: { params: z.object({ address: z.string().max(64) }), result: Empty },
} as const;

export type PtydMethod = keyof typeof ptydMethods;
export type PtydParams<M extends PtydMethod> = z.input<(typeof ptydMethods)[M]['params']>;
export type PtydParsedParams<M extends PtydMethod> = z.output<(typeof ptydMethods)[M]['params']>;
export type PtydResult<M extends PtydMethod> = z.output<(typeof ptydMethods)[M]['result']>;

export const ptydMethodNames = Object.keys(ptydMethods) as [PtydMethod, ...PtydMethod[]];

const RequestId = z.number().int().nonnegative();

export const PtydRequest = z.object({
  type: z.literal('request'),
  id: RequestId,
  method: z.enum(ptydMethodNames),
  params: z.unknown(),
});
export type PtydRequest = z.infer<typeof PtydRequest>;

/**
 * `not_isolated`: a runner ptyd that must be isolated from the agents and is not (`secured` false)
 * starts nothing.
 */
export const PtydErrorCode = z.enum(['bad_request', 'not_found', 'conflict', 'internal', 'not_isolated']);
export type PtydErrorCode = z.infer<typeof PtydErrorCode>;

export const PtydResponse = z.discriminatedUnion('ok', [
  z.object({ type: z.literal('response'), id: RequestId, ok: z.literal(true), result: z.unknown() }),
  z.object({
    type: z.literal('response'),
    id: RequestId,
    ok: z.literal(false),
    error: z.object({ code: PtydErrorCode, message: z.string() }),
  }),
]);
export type PtydResponse = z.infer<typeof PtydResponse>;

export const PtydEvent = z.discriminatedUnion('event', [
  z.object({ type: z.literal('event'), event: z.literal('output'), sessionId: SessionId, data: z.string() }),
  z.object({
    type: z.literal('event'),
    event: z.literal('exit'),
    sessionId: SessionId,
    exitCode: z.number().int().nullable(),
    signal: z.number().int().nullable(),
  }),
]);
export type PtydEvent = z.infer<typeof PtydEvent>;

export const PtydServerMessage = z.union([PtydResponse, PtydEvent]);
export type PtydServerMessage = z.infer<typeof PtydServerMessage>;
