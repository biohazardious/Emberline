/**
 * Credential gateway (spec §2 revision 2). The runner's git, which holds no credentials, talks smart
 * HTTP to `/api/internal/git/<capability>/…`; core adds the account's Basic header and streams both
 * bodies to and from the one repository the capability names, or, for an ssh address, speaks ssh to
 * it with Emberline's key (ssh-upstream.ts). A capability is 256 random bits for one git command:
 * - it is bound to project, account or SSH key (its id: a key replaced or deleted since fails with
 *   `ssh_key_missing`, Ruling 17), upstream URL, service and, for a push, ref and commit;
 * - it must be used within `firstUseMs`, ends after `operationMs`, and is released when the command
 *   ends; a receive-pack capability carries one push (git's lone-flush auth probe before it is answered here);
 * - it is accepted only from the runner's address.
 * Its value is never logged: the routes log nothing, errors redact it. Core never parses git objects;
 * it reads only the receive-pack command list (receive-pack.ts).
 */
import { randomBytes } from 'node:crypto';
import http from 'node:http';
import { pipeline, Readable, Transform } from 'node:stream';
import { createGunzip } from 'node:zlib';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { ContainerAddresses } from '../auth/container-addresses.js';
import type { Db } from '../db/index.js';
import { CommandFailedError } from '../command-exec.js';
import { HttpError } from '../errors.js';
import { addressSecrets } from '../forge/hosts.js';
import { type GitHttpCredential, redactCredential, urlUnderServer } from '../git-credentials.js';
import { PUSH_PROBE, type PushPlan, readPushRequest } from './receive-pack.js';
import { redactCapabilityUrls, withoutUrlCredentials } from './redact-text.js';
import { hostKeyStatus, knownHostKeyTypes, sshFingerprint } from '../ssh-keys/known-hosts.js';
import { getPublicKey, privateKeyById } from '../ssh-keys/store.js';
import { SecretsKeyError } from '../secrets/box.js';
import { openSshUpstream, parseSshRemote, sshWhere } from './ssh-upstream.js';

export { redactCapabilityUrls, type ScanMeter, withoutUrlCredentials } from './redact-text.js';
import {
  GitGatewayError,
  type GitGatewayErrorCode,
  type HostKeyDetails,
  openUpstream,
  UpstreamAgents,
} from './upstream.js';

export type GitService = 'git-upload-pack' | 'git-receive-pack';
/**
 * What the gateway reaches the repository with: a forge account over http(s), or an SSH key over
 * ssh, bound by its id (`keyScope`: `shared` or the project's id, the scope the key was chosen in).
 */
export type GatewayCredential =
  { kind: 'http'; http: GitHttpCredential } | { kind: 'ssh'; keyId: string; keyScope: 'shared' | string };
export interface GatewayGrant {
  projectId: string;
  upstreamUrl: string;
  credential: GatewayCredential;
  service: GitService;
  push?: PushPlan;
  firstUseMs?: number;
  operationMs?: number;
  /** Told how many bytes of a push went out so far. */
  onSent?: (bytes: number) => void;
}
export interface GatewayOutcome {
  code: GitGatewayErrorCode;
  message: string;
  /** host_key_unknown, host_key_changed: the key the server offered. */
  hostKey?: HostKeyDetails;
}

interface Capability extends GatewayGrant {
  firstUseMs: number;
  operationMs: number;
  createdAt: number;
  usedAt: number | null;
  requests: number;
  pushSent: boolean;
  bytes: number;
  controller: AbortController;
  outcome: GatewayOutcome | null;
  /** Set when it ran out of time: it no longer works, but `release` still reports why. */
  expiredAt: number | null;
}

const MINUTE = 60_000;
/** A server takes a connection within this, or it is not there. */
const CONNECT_MS = 15_000;
const GB = 1024 ** 3;
const MAX_REQUESTS = 100;
/** How long an expired capability's outcome waits for its `release` before it is dropped. */
const EXPIRED_KEPT_MS = 10 * MINUTE;
const TIMED_OUT: GatewayOutcome = {
  code: 'timeout',
  message: 'This git operation ran out of time; Emberline stopped it.',
};
/** Every method Node parses (CONNECT never reaches a route): the ones git does not use get a silent 405. */
const OTHER_METHODS = http.METHODS.filter((m) => m !== 'CONNECT' && m !== 'GET' && m !== 'POST');
export const CAPABILITY_ROUTE_PREFIX = '/api/internal/git/';
const PASSED_RESPONSE_HEADERS = ['content-type', 'cache-control', 'expires', 'pragma', 'content-encoding'];

/**
 * A request URL as it may be logged. Git sends the gateway's own spelling, which its routes keep out
 * of the log (`logLevel: 'silent'`); any other spelling (`/API/…`, `/api//…`, `internal%2Fgit`)
 * misses those routes, so any capability-shaped run (20+ base64url characters) of a path naming `internal` and `git`
 * is redacted here, wherever the path puts it. Other URLs are returned as they are.
 */
export function requestUrlForLog(url: string): string {
  let decoded = url;
  for (let i = 0; i < 3; i++) {
    const next = decoded.replace(/%([0-9a-f]{2})/gi, (_m, hex: string) =>
      String.fromCharCode(Number.parseInt(hex, 16)),
    );
    if (next === decoded) break;
    decoded = next;
  }
  if (!/internal/i.test(decoded) || !/git/i.test(decoded)) return url;
  // Any capability-shaped run (base64url, 20+), wherever the path puts it.
  const redacted = decoded.replace(/[A-Za-z0-9_-]{20,}/g, '[capability]');
  return redacted === decoded ? url : redacted;
}

/** What core knows is secret around a git command. */
export interface KnownSecrets {
  /** The forge account's credential, when the command used it. */
  credential?: GitHttpCredential | null;
  /** The addresses git was given (origin as configured, a URL a person typed): their passwords. */
  addresses?: readonly (string | null | undefined)[];
}

/** A text as written, percent-decoded and percent-encoded. */
function percentForms(text: string): string[] {
  const forms = new Set([text]);
  try {
    const decoded = decodeURIComponent(text);
    forms.add(decoded);
    forms.add(encodeURIComponent(decoded));
  } catch {
    // not percent-encoded
  }
  return [...forms];
}

/**
 * What to mask for a known address, as `[secret, shown]`: each password (and an http user name
 * that may be a token) in every form, and the Basic value git sends for it; a password shorter than
 * 3 characters only between its user name and `@`.
 */
function addressMasks(address: string): [secret: string, shown: string][] {
  const masks: [string, string][] = [];
  for (const { user, password } of addressSecrets(address)) {
    if (password === null) {
      for (const token of percentForms(user)) {
        if (token.length >= 3) masks.push([token, '***']);
        masks.push([Buffer.from(`${token}:`).toString('base64'), '[redacted]']);
      }
      continue;
    }
    if (!password) continue;
    for (const form of percentForms(password))
      masks.push(form.length >= 3 ? [form, '***'] : [`${user}:${form}@`, `${user}:***@`]);
    for (const name of percentForms(user))
      for (const form of percentForms(password))
        if (name.length + form.length >= 3)
          masks.push([Buffer.from(`${name}:${form}`).toString('base64'), '[redacted]']);
  }
  return masks;
}

/**
 * A git command's output or error as a person may read it: every secret core knows masked exactly
 * wherever it shows (the account's token and Basic value; an address's password as written,
 * percent-decoded and percent-encoded, and its Basic value; one shorter than 3 characters only
 * between its user name and `@`), then any other address's credentials (withoutUrlCredentials),
 * then any capability.
 */
export function redactGitText(text: string, known?: KnownSecrets): string {
  let out = redactCredential(text, known?.credential);
  const masks = (known?.addresses ?? []).flatMap((address) => (address ? addressMasks(address) : []));
  // Longest first: a password inside a longer one never leaves a piece of the longer one.
  for (const [secret, shown] of masks.sort((a, b) => b[0].length - a[0].length))
    out = out.split(secret).join(shown);
  return redactCapabilityUrls(withoutUrlCredentials(out));
}

/** One plain line for a gateway, core or runner-git failure: no secret core knows, no token, no capability. */
export function describeGitError(error: unknown, known?: KnownSecrets): string {
  if (error instanceof GitGatewayError || error instanceof HttpError)
    return redactGitText(error.message, known).slice(0, 300);
  if (error instanceof CommandFailedError && error.result.timedOut)
    return 'The Git server did not answer in time.';
  const stderr = (error as { stderr?: unknown }).stderr;
  const raw =
    typeof stderr === 'string' && stderr.trim()
      ? stderr
      : error instanceof Error
        ? error.message
        : String(error);
  // Redacted before the prefix goes (an address must never become the start of the line), and only
  // then: read again, the line would lose what git's messages keep.
  return (
    redactGitText(raw, known)
      .split('\n')
      .map((l) => l.replace(/^(?:fatal|error|remote):(?: |\s?(?=\*\*\*@))/, '').trim())
      .find(Boolean) ?? 'git failed'
  ).slice(0, 300);
}

const sizeText = (bytes: number) =>
  bytes >= GB
    ? `${Math.round(bytes / GB)} GB`
    : bytes >= 1024 ** 2
      ? `${Math.round(bytes / 1024 ** 2)} MB`
      : `${bytes} bytes`;

const httpCredential = (grant: GatewayGrant): GitHttpCredential | null =>
  grant.credential.kind === 'http' ? grant.credential.http : null;

const GZIP = new Set(['gzip', 'x-gzip']);
/** The copy for an ssh address without a usable key (spec). */
export const MISSING_KEY = "Create a key in Settings → Git accounts, or in this project's settings.";

const plain = (reply: FastifyReply, status: number, message: string) =>
  reply.code(status).type('text/plain; charset=utf-8').send(`${message}\n`);

type GitRequest = FastifyRequest<{ Params: { capability: string }; Querystring: { service?: string } }>;

export class GitGateway {
  baseUrl: string;
  private readonly caps = new Map<string, Capability>();
  private readonly clones = new Map<
    string,
    { capability: string; ended: boolean; outcome: GatewayOutcome | null }
  >();
  private readonly agents = new UpstreamAgents();
  private addresses: ContainerAddresses | null = null;
  private readonly maxBytes: number;
  private readonly idleTimeoutMs: number;

  constructor(
    private readonly options: {
      baseUrl: string;
      runnerHosts: string[];
      maxBytes?: number;
      idleTimeoutMs?: number;
      lookup?: (host: string) => Promise<string[]>;
      /** Core's own networks (tests); see ContainerAddressesOptions.localNetworks. */
      localNetworks?: () => string[];
      /** EMBERLINE_CONTAINER_NETWORKS. */
      containerNetworks?: readonly string[];
      /** EMBERLINE_TRUST_CONTAINER_DNS. */
      trustContainerDns?: boolean;
      /** Core's database: SSH keys and host keys, for ssh capabilities. */
      db?: Db;
    },
  ) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.maxBytes = options.maxBytes ?? 4 * GB;
    this.idleTimeoutMs = options.idleTimeoutMs ?? 2 * MINUTE;
  }

  get size(): number {
    let live = 0;
    for (const cap of this.caps.values()) if (cap.expiredAt === null) live++;
    return live;
  }

  issue(grant: GatewayGrant): { capability: string; url: string } {
    const credential = grant.credential;
    if (
      credential.kind === 'http' &&
      !urlUnderServer(grant.upstreamUrl, credential.http.serverUrl, credential.http.anyCase)
    ) {
      throw new GitGatewayError(
        'url_refused',
        `Emberline uses this account only for repositories under ${credential.http.serverUrl}.`,
      );
    }
    if (credential.kind === 'ssh') {
      if (!parseSshRemote(grant.upstreamUrl))
        throw new GitGatewayError('url_refused', 'Emberline uses an SSH key only for an ssh address.');
      if (!this.options.db) throw new Error('the git gateway needs the database for ssh');
      // Defence in depth: a capability never carries another project's key.
      if (credential.keyScope !== 'shared' && credential.keyScope !== grant.projectId)
        throw new Error("an ssh capability uses the shared key or its own project's key");
    }
    if ((grant.service === 'git-receive-pack') !== Boolean(grant.push))
      throw new Error('a push capability needs a push plan, and only it');
    this.sweep();
    const capability = randomBytes(32).toString('base64url');
    this.caps.set(capability, {
      ...grant,
      firstUseMs: grant.firstUseMs ?? 2 * MINUTE,
      operationMs: grant.operationMs ?? 10 * MINUTE,
      createdAt: Date.now(),
      usedAt: null,
      requests: 0,
      pushSent: false,
      bytes: 0,
      controller: new AbortController(),
      outcome: null,
      expiredAt: null,
    });
    return { capability, url: `${this.baseUrl}${CAPABILITY_ROUTE_PREFIX}${capability}` };
  }

  /** The git command ended: the capability stops working. Returns why core refused or the forge failed, if it did. */
  release(capability: string): GatewayOutcome | null {
    const cap = this.caps.get(capability);
    if (!cap) return null;
    cap.controller.abort();
    this.caps.delete(capability);
    return cap.outcome;
  }

  /** One runner git command with a fresh capability, released when it ends; failures become one plain GitGatewayError. */
  async run<T>(grant: GatewayGrant, command: (url: string) => Promise<T>): Promise<T> {
    const { capability, url } = this.issue(grant);
    // Held here: the outcome stays readable even if the capability expires while git runs.
    const record = this.caps.get(capability)!;
    try {
      return await command(url);
    } catch (error) {
      const outcome = record.outcome;
      throw outcome
        ? new GitGatewayError(outcome.code, outcome.message, { hostKey: outcome.hostKey })
        : new GitGatewayError('git_failed', describeGitError(error, { credential: httpCredential(grant) }), {
            cause: error,
          });
    } finally {
      this.release(capability);
    }
  }

  trackClone(projectId: string, capability: string): void {
    this.clones.set(projectId, { capability, ended: false, outcome: null });
  }

  /** The import clone's PTY ended: release its capability (first call only); the outcome stays for the tail. */
  endClone(projectId: string): { first: boolean; outcome: GatewayOutcome | null } | null {
    const clone = this.clones.get(projectId);
    if (!clone) return null;
    if (clone.ended) return { first: false, outcome: clone.outcome };
    clone.ended = true;
    clone.outcome = this.release(clone.capability);
    return { first: true, outcome: clone.outcome };
  }

  forgetClone(projectId: string): void {
    const clone = this.clones.get(projectId);
    if (clone) this.release(clone.capability);
    this.clones.delete(projectId);
  }

  register(app: FastifyInstance): void {
    // Methods Fastify does not route by default (PROPFIND, MKCOL, …) would reach its logged 404.
    for (const method of OTHER_METHODS) {
      if (!app.supportedMethods.includes(method)) app.addHttpMethod(method);
    }
    void app.register(async (scope) => {
      // Smart HTTP bodies stay streams: nothing buffers or parses them here.
      scope.addContentTypeParser(
        ['application/x-git-upload-pack-request', 'application/x-git-receive-pack-request'],
        (_request, payload, done) => done(null, payload),
      );
      // The path holds the capability: these routes log nothing. HEAD is never sent on to the forge.
      const options = { logLevel: 'silent' as const, exposeHeadRoute: false };
      scope.get(`${CAPABILITY_ROUTE_PREFIX}:capability/info/refs`, options, (request, reply) =>
        this.handle(request as GitRequest, reply, 'advertise'),
      );
      scope.post(`${CAPABILITY_ROUTE_PREFIX}:capability/git-upload-pack`, options, (request, reply) =>
        this.handle(request as GitRequest, reply, 'git-upload-pack'),
      );
      scope.post(`${CAPABILITY_ROUTE_PREFIX}:capability/git-receive-pack`, options, (request, reply) =>
        this.handle(request as GitRequest, reply, 'git-receive-pack'),
      );
      // Any other path (dumb HTTP, a typo): the same 404; any other method: 405. No request log with the URL.
      scope.route({
        ...options,
        method: ['GET', 'POST'],
        url: `${CAPABILITY_ROUTE_PREFIX}*`,
        handler: (_request, reply) => plain(reply, 404, 'No such git operation (it ended or expired).'),
      });
      scope.route({
        ...options,
        method: OTHER_METHODS,
        url: `${CAPABILITY_ROUTE_PREFIX}*`,
        handler: (_request, reply) =>
          plain(reply.header('allow', 'GET, POST'), 405, 'The git gateway answers only GET and POST.'),
      });
    });
  }

  dispose(): void {
    for (const capability of [...this.caps.keys()]) this.release(capability);
    this.clones.clear();
    this.addresses?.stop();
    this.agents.destroy();
  }

  private sweep(): void {
    const now = Date.now();
    for (const [capability, cap] of [...this.caps]) {
      if (cap.expiredAt !== null && now > cap.expiredAt + EXPIRED_KEPT_MS) this.caps.delete(capability);
      else this.live(capability);
    }
  }

  /** The capability if it may still be used. One past its time stops working and keeps why until released. */
  private live(capability: string): Capability | null {
    const cap = this.caps.get(capability);
    if (!cap || cap.expiredAt !== null) return null;
    const now = Date.now();
    if (
      now > cap.createdAt + cap.operationMs ||
      (cap.usedAt === null && now > cap.createdAt + cap.firstUseMs)
    ) {
      cap.expiredAt = now;
      cap.outcome ??= TIMED_OUT;
      cap.controller.abort();
      return null;
    }
    return cap;
  }

  private fromRunner(ip: string | undefined): Promise<boolean> {
    this.addresses ??= new ContainerAddresses(this.options.runnerHosts, {
      lookup: this.options.lookup,
      localNetworks: this.options.localNetworks,
      containerNetworks: this.options.containerNetworks,
      trustDns: this.options.trustContainerDns,
    });
    // A miss resolves the runner's name again (rate-limited): a runner restart must not lock git out for a minute.
    return this.addresses.hasOrRefresh(ip);
  }

  private refuse(
    cap: Capability,
    reply: FastifyReply,
    status: number,
    code: GitGatewayErrorCode,
    message: string,
    hostKey?: HostKeyDetails,
  ) {
    cap.outcome ??= hostKey ? { code, message, hostKey } : { code, message };
    return plain(reply, status, message);
  }

  /** Counts bytes in both directions against the operation's cap. */
  private meter(cap: Capability, source: Readable, onBytes?: (bytes: number) => void): Readable {
    let own = 0;
    const counter = new Transform({
      transform: (chunk: Buffer, _encoding, done) => {
        cap.bytes += chunk.length;
        if (cap.bytes > this.maxBytes) {
          const message = `This git operation moved more than ${sizeText(this.maxBytes)}; Emberline stopped it.`;
          cap.outcome ??= { code: 'too_large', message };
          done(new GitGatewayError('too_large', message));
          return;
        }
        onBytes?.((own += chunk.length));
        done(null, chunk);
      },
    });
    return pipeline(source, counter, () => undefined);
  }

  private async handle(request: GitRequest, reply: FastifyReply, kind: 'advertise' | GitService) {
    if (!(await this.fromRunner(request.raw.socket.remoteAddress)))
      return plain(reply, 403, "Only Emberline's own git (the ops container) may use the git gateway.");
    const cap = this.live(request.params.capability);
    // Unknown, used up and expired get the same answer.
    if (!cap) return plain(reply, 404, 'No such git operation (it ended or expired).');
    const service = kind === 'advertise' ? request.query.service : kind;
    if (service !== cap.service)
      return this.refuse(
        cap,
        reply,
        403,
        'service_refused',
        `This git operation may only use ${cap.service}.`,
      );
    // A POST body is git's own request, kept a stream by the parser above; anything else is refused.
    const contentType = request.headers['content-type'];
    if (
      kind !== 'advertise' &&
      !(request.body instanceof Readable && contentType === `application/x-${kind}-request`)
    )
      return this.refuse(cap, reply, 415, 'service_refused', 'This is not a git request.');
    if (++cap.requests > MAX_REQUESTS)
      return this.refuse(cap, reply, 429, 'service_refused', 'Too many requests for one git operation.');
    if (kind === 'git-receive-pack') {
      if (cap.pushSent) return this.refuse(cap, reply, 403, 'service_refused', 'This push was already sent.');
      cap.pushSent = true;
    }
    cap.usedAt ??= Date.now();
    const signal = AbortSignal.any([
      cap.controller.signal,
      AbortSignal.timeout(Math.max(1, cap.createdAt + cap.operationMs - Date.now())),
    ]);
    // Out of time (not released): say so, whatever the stream it cut says.
    signal.addEventListener('abort', () => {
      if (!cap.controller.signal.aborted) cap.outcome ??= TIMED_OUT;
    });
    const agent = request.headers['user-agent'];
    const headers: Record<string, string> = {
      'user-agent':
        typeof agent === 'string' && agent.startsWith('git/') ? agent.slice(0, 200) : 'git/emberline',
    };
    const gitProtocol = request.headers['git-protocol'];
    // Protocol v2 only for upload-pack: receive-pack's command list must stay the v0 one core reads.
    if (cap.service === 'git-upload-pack' && typeof gitProtocol === 'string')
      headers['git-protocol'] = gitProtocol;
    let body: Readable | undefined;
    if (kind === 'advertise') {
      headers.accept = '*/*';
    } else {
      headers['content-type'] = `application/x-${kind}-request`;
      headers.accept = `application/x-${kind}-result`;
      const encoding = request.headers['content-encoding'];
      const source = request.body as Readable;
      if (kind === 'git-receive-pack') {
        if (encoding && encoding !== 'identity')
          return this.refuse(cap, reply, 403, 'ref_refused', 'A compressed push request is not accepted.');
        let pushed: Readable | typeof PUSH_PROBE;
        try {
          // Nothing reaches the forge before the command list passed; a list that does not come in
          // the idle limit, or a release, ends the wait.
          pushed = await readPushRequest(
            source,
            cap.push!,
            AbortSignal.any([signal, AbortSignal.timeout(this.idleTimeoutMs)]),
          );
        } catch (error) {
          const message =
            error instanceof GitGatewayError ? error.message : 'The push request could not be read.';
          // The rest of the body is not read: close the connection after the answer.
          reply.header('connection', 'close');
          return this.refuse(cap, reply, 403, 'ref_refused', message);
        }
        if (pushed === PUSH_PROBE) {
          // git's auth probe before a large push: answered here, nothing to send; the push follows.
          cap.pushSent = false;
          return reply
            .code(200)
            .header('cache-control', 'no-cache')
            .type('application/x-git-receive-pack-result')
            .send('');
        }
        body = this.meter(cap, pushed, cap.onSent);
      } else if (cap.credential.kind === 'ssh') {
        // git gzips a large upload-pack request; ssh carries git's own bytes.
        if (typeof encoding === 'string' && GZIP.has(encoding))
          body = this.meter(
            cap,
            pipeline(source, createGunzip(), () => undefined),
          );
        else if (encoding && encoding !== 'identity')
          return this.refuse(
            cap,
            reply,
            415,
            'service_refused',
            'This git request is encoded in a way Emberline does not read.',
          );
        else body = this.meter(cap, source);
      } else {
        if (typeof encoding === 'string') headers['content-encoding'] = encoding;
        body = this.meter(cap, source);
      }
    }
    if (cap.credential.kind === 'ssh') {
      const v2 =
        cap.service === 'git-upload-pack' &&
        typeof gitProtocol === 'string' &&
        /(?:^|:)version=2(?::|$)/.test(gitProtocol);
      return this.viaSsh(cap, cap.credential, reply, body, v2, signal);
    }
    const credential = cap.credential.http;
    const upstream = new URL(
      `${cap.upstreamUrl.replace(/\/+$/, '')}/${kind === 'advertise' ? `info/refs?service=${cap.service}` : kind}`,
    );
    let res: http.IncomingMessage;
    try {
      res = await openUpstream({
        url: upstream,
        method: kind === 'advertise' ? 'GET' : 'POST',
        headers,
        body,
        credential,
        agents: this.agents,
        signal,
        idleTimeoutMs: this.idleTimeoutMs,
        connectTimeoutMs: CONNECT_MS,
      });
    } catch (error) {
      const e =
        error instanceof GitGatewayError
          ? error
          : new GitGatewayError('network', `Couldn't reach ${upstream.host}.`);
      return this.refuse(cap, reply, 502, e.code, e.message);
    }
    const status = res.statusCode ?? 502;
    if (status === 401 || status === 403) {
      res.resume();
      // Never 401 to git: it would ask a credential helper or askPass from the repository's config.
      return this.refuse(
        cap,
        reply,
        403,
        'auth_refused',
        `The forge refused the account's token for ${upstream.host}.`,
      );
    }
    if (status === 404) {
      res.resume();
      return this.refuse(
        cap,
        reply,
        404,
        'not_found',
        `${upstream.host} has no repository at ${new URL(cap.upstreamUrl).pathname} that this account can see.`,
      );
    }
    if (status >= 300) {
      res.resume();
      return this.refuse(cap, reply, 502, 'http_status', `${upstream.host} answered HTTP ${status}.`);
    }
    for (const name of PASSED_RESPONSE_HEADERS) {
      const value = res.headers[name];
      if (typeof value === 'string') reply.header(name, value);
    }
    return reply.code(status).send(this.meter(cap, res));
  }

  /** The request over ssh with the capability's key (Ruling 17: that key, or none). */
  private async viaSsh(
    cap: Capability,
    credential: Extract<GatewayCredential, { kind: 'ssh' }>,
    reply: FastifyReply,
    body: Readable | undefined,
    protocolV2: boolean,
    signal: AbortSignal,
  ) {
    const db = this.options.db!;
    const remote = parseSshRemote(cap.upstreamUrl)!;
    const scope = credential.keyScope === 'shared' ? 'shared' : { projectId: credential.keyScope };
    let key: ReturnType<typeof privateKeyById>;
    try {
      key = privateKeyById(db, credential.keyId);
    } catch (error) {
      if (!(error instanceof SecretsKeyError)) throw error;
      return this.refuse(
        cap,
        reply,
        403,
        'ssh_key_missing',
        `Emberline could not open its SSH key (the secrets key changed). ${MISSING_KEY}`,
      );
    }
    const bound =
      key &&
      (key.scope === 'shared'
        ? credential.keyScope === 'shared'
        : key.scope.projectId === credential.keyScope);
    if (!key || !bound) {
      const message = getPublicKey(db, scope)
        ? 'The SSH key was replaced while this git operation was starting; run it again.'
        : MISSING_KEY;
      return this.refuse(cap, reply, 403, 'ssh_key_missing', message);
    }
    const where = sshWhere(remote);
    let res: Awaited<ReturnType<typeof openSshUpstream>>;
    try {
      res = await openSshUpstream({
        url: cap.upstreamUrl,
        privateKey: key.privateKey,
        service: cap.service,
        body,
        protocolV2,
        signal,
        idleTimeoutMs: this.idleTimeoutMs,
        hostKeyTypes: knownHostKeyTypes(db, remote.host, remote.port),
        keyShownIn: credential.keyScope === 'shared' ? 'Settings → Git accounts' : "this project's settings",
        hostKey: (info) => {
          const status = hostKeyStatus(db, info.host, info.port, info.keyType, info.key);
          if (status === 'pinned' || status === 'trusted') return 'ok';
          const hostKey = { ...info, fingerprint: sshFingerprint(info.key) };
          return status === 'unknown'
            ? new GitGatewayError(
                'host_key_unknown',
                `Emberline does not know the host key of ${where} (${info.keyType} ${hostKey.fingerprint}). Trust it only if it is the one the server's admin publishes.`,
                { hostKey },
              )
            : new GitGatewayError(
                'host_key_changed',
                `The host key of ${where} is not the one Emberline knows (${info.keyType} ${hostKey.fingerprint} offered), so Emberline did not connect. If the server's key really changed, remove the stored key in Settings → Git accounts.`,
                { hostKey },
              );
        },
      });
    } catch (error) {
      const e =
        error instanceof GitGatewayError ? error : new GitGatewayError('network', `Couldn't reach ${where}.`);
      const status =
        e.code === 'auth_refused' || e.code === 'ssh_key_missing' ? 403 : e.code === 'not_found' ? 404 : 502;
      return this.refuse(cap, reply, status, e.code, e.message, e.hostKey);
    }
    // A connection that drops or stalls mid-stream: git's own error would only say the stream ended.
    res.body.on('error', (error) => {
      if (error instanceof GitGatewayError) cap.outcome ??= { code: error.code, message: error.message };
    });
    return reply
      .code(200)
      .header('cache-control', 'no-cache')
      .type(res.contentType)
      .send(this.meter(cap, res.body));
  }
}
