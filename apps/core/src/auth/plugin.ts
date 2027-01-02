import {
  type AtHome,
  type AuthState,
  ChangePasswordBody,
  CSRF_HEADER,
  INVALID_CODE,
  JOB_HOOK_PATH,
  LoginBody,
  OfferSecondStepBody,
  SecretsKeyBody,
  type SecretsKeyResponse,
  SECOND_STEP_REQUIRED,
  type SecondStepOffer,
  type SecondStepStatus,
  type SecondStepTurnedOn,
  SESSION_KEY_MISSING_MESSAGE,
  SESSION_KEY_PROTOCOL_PREFIX,
  type SessionIssued,
  type SignIn,
  SetAtHomeBody,
  SetupBody,
  TurnOffSecondStepBody,
  TurnOnSecondStepBody,
} from '@emberline/protocol';
import { createHash } from 'node:crypto';
import { isIP } from 'node:net';
import { hash, verify } from '@node-rs/argon2';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { type CoreConfig, normalizeHostName } from '../config.js';
import { type Db, getSetting, setSetting } from '../db/index.js';
import { conflict, HttpError } from '../errors.js';
import type { PtydBridge } from '../ptyd-bridge.js';
import { installedSecretsKey } from '../secrets/box.js';
import { ContainerAddresses } from './container-addresses.js';
import { ASK_AT_HOME_KEY, PASSWORD_KEY, setupOpen } from './first-password.js';
import { isFromHome, isSurelyFromHome } from './home-network.js';
import { isInside } from './inside.js';
import { knownBrowser, newKnownBrowser } from './known-browser.js';
import {
  newSecret,
  secondStepOn,
  secondStepStatus,
  takeSecondStep,
  turnOffSecondStep,
  turnOnSecondStep,
} from './second-step.js';
import { normalizeIp, SessionStore } from './sessions.js';
import { throttleKey } from './throttle-key.js';

/**
 * Browsers send a cookie to every port of its host, so a named install (EMBERLINE_INSTANCE_NAME) beside
 * another one has a cookie of its own: signing in to one leaves the sign-in to the other alone.
 */
function sessionCookieName(instanceName: string | undefined): string {
  if (!instanceName) return 'emberline_session';
  return `emberline_session_${createHash('sha256').update(instanceName).digest('hex').slice(0, 8)}`;
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
/** Public, but only a signed-in person sees the details. */
const HEALTH_ROUTE = '/api/health/deep';
const PUBLIC_ROUTES = new Set([
  '/api/health',
  HEALTH_ROUTE,
  '/api/auth/state',
  '/api/auth/setup',
  '/api/auth/login',
  '/api/auth/enter',
]);
/** Machine-to-machine routes (runner -> core) that carry their own credentials. */
const INTERNAL_PREFIX = '/api/internal/';
/**
 * Live demo assets, authorized by the signed capability token in their path. They are requested by
 * sandboxed (opaque-origin, `Origin: null`) documents and by the runner's browser, neither of
 * which carries a session.
 */
const DEMO_ASSET_ROUTES = new Set(['/api/demo/:token', '/api/demo/:token/*']);

/**
 * A scheduled job's web address, called by other services: its handler accepts only that job's own
 * secret, in the Authorization header (no page on another site can send that without a preflight).
 */
export const JOB_HOOK_ROUTE = `${JOB_HOOK_PATH}:id`;

/** How soon after `reset-password` the terminals and event streams of the old sessions close. */
const REMOVED_SESSIONS_MS = 5_000;

const MAX_FAILURES = 5;
const FAILURE_WINDOW_MS = 15 * 60_000;
const MAX_TRACKED_CLIENTS = 10_000;
/** How long a new secret waits for the first code of the app. */
const OFFER_MS = 15 * 60_000;
/** The longest browsers keep a cookie. */
const KNOWN_BROWSER_S = 400 * 86_400;

/** Why a session cookie that exists is not accepted here; the login screen shows it. */
export const ADDRESS_CHANGED_MESSAGE = 'signed out: your network address changed';
export const FROM_CONTAINER_MESSAGE =
  "session cookies are not accepted from Emberline's own containers (an agent's preview could have replayed it)";
export const LOGIN_FROM_CONTAINER_MESSAGE =
  "signing in is not possible from one of Emberline's own containers";
export const SETUP_FROM_CONTAINER_MESSAGE =
  "the admin password cannot be set from one of Emberline's own containers";

export const SETUP_NOT_FROM_HOME_MESSAGE =
  'the admin password can be set only from your own network: open Emberline by its address there, or set EMBERLINE_SETUP_FROM_ANYWHERE=true';

export const SETUP_CLOSED_MESSAGE =
  'the time to choose the admin password is over: restart Emberline and open this page within an hour, or set EMBERLINE_INITIAL_PASSWORD';

const signedInRequests = new WeakSet<FastifyRequest>();
/** Whether a public route that tells a signed-in person more ({@link HEALTH_ROUTE}) was asked by one. */
export const isSignedIn = (request: FastifyRequest): boolean => signedInRequests.has(request);

type SessionState = 'ok' | 'none' | 'address_changed' | 'key_missing' | 'from_container';

const isUpgrade = (r: FastifyRequest) => r.headers.upgrade?.toLowerCase() === 'websocket';
/** The per-login key: the CSRF header value, or on a WebSocket upgrade the `emberline.key.*` subprotocol. */
const presentedKey = (r: FastifyRequest): string | undefined => {
  if (isUpgrade(r)) {
    const offered = String(r.headers['sec-websocket-protocol'] ?? '')
      .split(',')
      .map((p) => p.trim());
    return (
      offered
        .find((p) => p.startsWith(SESSION_KEY_PROTOCOL_PREFIX))
        ?.slice(SESSION_KEY_PROTOCOL_PREFIX.length) || undefined
    );
  }
  const v = r.headers[CSRF_HEADER];
  return typeof v === 'string' && v !== '' ? v : undefined;
};

/**
 * Single-user auth (docs/DESIGN.md §3.8).
 *
 * - Password hashed with argon2id, set once: from `EMBERLINE_INITIAL_PASSWORD` (first-password.ts), or
 *   during first-run setup by the first visitor, who comes within an hour, is never one of Emberline's
 *   own containers and comes from the home network (home-network.ts), unless
 *   `EMBERLINE_SETUP_FROM_ANYWHERE` says otherwise.
 * - On the home network the password is asked for too, unless the person switched that off.
 * - HTTP-only, SameSite=Lax session cookie.
 * - CSRF: mutating /api requests must send the `x-emberline-csrf` header (a custom header cannot
 *   be sent cross-origin without a CORS preflight, which core never allows) and any Origin header
 *   must match the Host. WebSocket upgrades are GETs, so the Origin check also blocks cross-site
 *   WebSocket hijacking.
 * - Per-login key (0.5.0): setup, login and a password change answer a random `sessionKey` that the
 *   browser keeps in localStorage; only its SHA-256 is stored, and it is never logged. Signed in,
 *   every non-GET request sends it as the `x-emberline-csrf` value and every WebSocket upgrade as
 *   the subprotocol `emberline.key.<key>` (never in a URL, which proxies log). A plain GET is
 *   authorised by the cookie alone (navigation, images, frames, downloads). A cookie without its key
 *   is refused with `session_key_missing`, so a stolen cookie cannot change anything. A session
 *   from before 0.5.0 has no key and is refused on every request: the person signs in once. The key
 *   is checked whether or not sessions are bound to the address (`EMBERLINE_SESSION_BIND_IP`).
 * - Optional second step (second-step.ts): with the password right, a sign-in also needs a code.
 * - A sign-in ends the sessions its request's cookies name (this browser's older one, whichever
 *   address it came from); other devices keep theirs.
 */
export function registerAuth(
  app: FastifyInstance,
  {
    db,
    config,
    ptyd,
    onSignedIn,
  }: {
    db: Db;
    config: CoreConfig;
    ptyd: PtydBridge;
    /** Every request of someone signed in. */
    onSignedIn?: (request: FastifyRequest) => void;
  },
): SessionStore {
  const store = new SessionStore(db, config.sessionTtlMs);
  const plainCookie = sessionCookieName(config.instanceName);
  /** Over HTTPS the cookie carries the `__Host-` prefix: Secure, host-only, path `/` (S18). */
  const secureCookie = `__Host-${plainCookie}`;
  const knownCookie = `${plainCookie}_known`;
  const startedAt = Date.now();
  store.purgeExpired();
  const failures = new Map<string, { count: number; since: number }>();

  if (getSetting<string>(db, PASSWORD_KEY) === undefined) {
    app.log.warn('No admin password yet: open Emberline in a browser and choose one now');
  }

  // HTTPS is detected per request (X-Forwarded-Proto counts with EMBERLINE_TRUST_PROXY), so a TLS
  // proxy gets Secure cookies without extra configuration; plain-HTTP LAN access keeps working.
  const isSecure = (request: FastifyRequest) => config.secureCookies || request.protocol === 'https';
  /** Over HTTPS only the cookie that no page on a neighbouring name can set. */
  const sessionToken = (request: FastifyRequest) =>
    request.cookies[secureCookie] ?? (isSecure(request) ? undefined : request.cookies[plainCookie]);

  // Cookies ignore ports: a browser sends the session cookie to every preview server on Emberline's
  // host, where agent-written code runs and could replay it to core (from the runner over
  // http://core:7420, or from the engine). The direct peer decides, whatever a proxy header says.
  const containers = new ContainerAddresses(config.containerHosts ?? [], {
    containerNetworks: config.containerNetworks ?? [],
    trustDns: config.trustContainerDns,
    onKeptAnswer: (host, code) =>
      app.log.warn(
        `Looking up the container name ${host} failed (${code}); its last known address still counts`,
      ),
  });
  // A runner that connects again has restarted, likely with a new address: learn it now, not on the
  // next timer. Only the runner's connection triggers this; a stranger's cookie never costs a lookup.
  const onPtydStatus = (status: string) => {
    if (status === 'connected') void containers.refresh();
  };
  ptyd.on('status', onPtydStatus);
  const removedTimer = setInterval(() => store.dropRemoved(), REMOVED_SESSIONS_MS);
  removedTimer.unref();
  app.addHook('onClose', async () => {
    ptyd.off('status', onPtydStatus);
    clearInterval(removedTimer);
    containers.stop();
  });
  const bindIp = config.sessionBindIp ?? true;

  /** `key`: the per-login key the request sent; `undefined` when it needs none, `null` when it needs one and sent none. */
  const sessionState = async (request: FastifyRequest, key?: string | null): Promise<SessionState> => {
    const token = sessionToken(request);
    if (!token) return 'none';
    if (await containers.hasConfirmed(request.raw.socket.remoteAddress)) return 'from_container';
    return store.check(token, request.ip, { bindIp, key });
  };

  /** Signs this browser in again and returns the new per-login key for the response body. */
  const issueSession = (request: FastifyRequest, reply: FastifyReply): string => {
    // This browser's previous session (address changed, from before the key, or still live) ends
    // here, with its WebSockets: whoever gets that address next cannot use its cookie.
    store.revoke(request.cookies[secureCookie]);
    store.revoke(request.cookies[plainCookie]);
    const { token, key, expiresAt } = store.create(request.headers['user-agent'], request.ip);
    const secure = isSecure(request);
    reply.setCookie(secure ? secureCookie : plainCookie, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure,
      path: '/',
      expires: expiresAt,
    });
    return key;
  };

  const hostAllowed = hostAllowList(config);
  app.addHook('onRequest', async (request, reply) => {
    // DNS rebinding: a page on evil.example that re-points its name at this machine would be
    // same-origin with us. Browsers still send the attacker's name as Host, so refuse unknown names
    // (this covers the API, the SPA and /metrics). IP literals cannot be rebound.
    if (!hostAllowed(request.host)) {
      return reply.code(421).send({
        error: 'misdirected_request',
        message: request.headers['x-forwarded-host']
          ? `Host "${request.host}" is not allowed. Set EMBERLINE_TRUST_PROXY to the address of your proxy, ${normalizeIp(request.raw.socket.remoteAddress)}, or add the host to EMBERLINE_ALLOWED_HOSTS.`
          : `Host "${request.host}" is not allowed. Add it to EMBERLINE_ALLOWED_HOSTS.`,
      });
    }
    // Absolute-form targets (`GET http://host/api/...`) are only meant for proxies.
    if (!request.raw.url?.startsWith('/')) {
      return reply.code(400).send({ error: 'bad_request', message: 'origin-form request target required' });
    }
    // Decide on the route pattern the router actually matched, never on the raw URL: the router
    // percent-decodes paths, so `/%61pi/...` reaches `/api/...` handlers. Unmatched requests only
    // reach the 404 / SPA fallback handler.
    const route = request.routeOptions.url;
    if (!route?.startsWith('/api/')) return;
    if (route.startsWith(INTERNAL_PREFIX)) return;
    if (SAFE_METHODS.has(request.method) && DEMO_ASSET_ROUTES.has(route)) return;
    if (request.method === 'POST' && route === JOB_HOOK_ROUTE) return;

    const origin = request.headers.origin;
    if (origin && !sameHost(origin, request.host)) {
      return reply.code(403).send({ error: 'forbidden', message: 'cross-origin request rejected' });
    }
    // Browsers always send Origin on WebSocket handshakes; a missing one is a non-browser client
    // that has no business holding a session cookie here.
    if (!origin && isUpgrade(request)) {
      return reply
        .code(403)
        .send({ error: 'forbidden', message: 'WebSocket upgrades need an Origin header' });
    }
    // Presence only: any value makes a cross-origin request need a preflight. Signed in, the value
    // must be the session's key (checked below).
    if (!SAFE_METHODS.has(request.method) && !request.headers[CSRF_HEADER]) {
      return reply.code(403).send({ error: 'csrf', message: `missing ${CSRF_HEADER} header` });
    }
    if (route === HEALTH_ROUTE && (await sessionState(request)) === 'ok') signedInRequests.add(request);
    if (PUBLIC_ROUTES.has(route)) return;
    // Core itself, for a step a signed-in person said yes to (auth/inside.ts).
    if (isInside(request.headers)) return;
    const needsKey = !SAFE_METHODS.has(request.method) || isUpgrade(request);
    const session = await sessionState(request, needsKey ? (presentedKey(request) ?? null) : undefined);
    if (session === 'from_container') {
      return reply.code(403).send({ error: 'session_from_container', message: FROM_CONTAINER_MESSAGE });
    }
    if (session === 'address_changed') {
      return reply.code(401).send({ error: 'session_address_changed', message: ADDRESS_CHANGED_MESSAGE });
    }
    if (session === 'key_missing') {
      return reply.code(401).send({ error: 'session_key_missing', message: SESSION_KEY_MISSING_MESSAGE });
    }
    if (session !== 'ok') {
      return reply.code(401).send({ error: 'unauthorized', message: 'login required' });
    }
    onSignedIn?.(request);
    // Terminals and the event stream stay open for hours: logout, a new sign-in from this browser or
    // a password change closes them.
    if (isUpgrade(request)) {
      store.bindConnection(sessionToken(request)!, request.raw.socket);
    }
  });

  /** Why this visitor may not choose the first password, or null. */
  const setupRefusal = (request: FastifyRequest): { error: string; message: string } | null => {
    if (config.setupFromAnywhere !== true && !isFromHome(request))
      return { error: 'setup_not_from_home', message: SETUP_NOT_FROM_HOME_MESSAGE };
    if (!setupOpen(db, startedAt)) return { error: 'setup_closed', message: SETUP_CLOSED_MESSAGE };
    return null;
  };
  const askAtHome = () => getSetting<boolean>(db, ASK_AT_HOME_KEY) !== false;

  app.get('/api/auth/state', async (request): Promise<AuthState> => {
    // A key the browser sends is checked; without one the answer says whether the cookie alone is
    // valid, and the web app asks for a sign-in when it holds no key.
    const session = await sessionState(request, presentedKey(request));
    const setupRequired = getSetting<string>(db, PASSWORD_KEY) === undefined;
    const refusal = setupRequired ? setupRefusal(request) : null;
    const open = !setupRequired && session !== 'ok' && !askAtHome() && isSurelyFromHome(request);
    return {
      setupRequired,
      ...(refusal ? { setupRefused: refusal.message } : {}),
      ...(open && !(await containers.hasConfirmed(request.raw.socket.remoteAddress))
        ? { openAtHome: true }
        : {}),
      authenticated: session === 'ok',
      ...(config.containerId && !setupRequired && session !== 'ok'
        ? { containerId: config.containerId }
        : {}),
      ...(config.instanceName ? { instanceName: config.instanceName } : {}),
      ...(session === 'address_changed' ? { signedOut: ADDRESS_CHANGED_MESSAGE } : {}),
      ...(session === 'key_missing' ? { signedOut: SESSION_KEY_MISSING_MESSAGE } : {}),
    };
  });

  app.post('/api/auth/setup', async (request, reply) => {
    if (getSetting<string>(db, PASSWORD_KEY) !== undefined) throw conflict('setup already completed');
    // After a password reset agents may be running; they must not choose the new password.
    if (await containers.hasOrRefresh(request.raw.socket.remoteAddress)) {
      throw new HttpError(403, 'setup_from_container', SETUP_FROM_CONTAINER_MESSAGE);
    }
    const refusal = setupRefusal(request);
    if (refusal) throw new HttpError(403, refusal.error, refusal.message);
    const { password } = SetupBody.parse(request.body);
    const passwordHash = await hash(password);
    // Again, with nothing awaited before the write: two visitors at once must not both set a password.
    if (getSetting<string>(db, PASSWORD_KEY) !== undefined) throw conflict('setup already completed');
    setSetting(db, PASSWORD_KEY, passwordHash);
    turnOffSecondStep(db);
    // After a reset: nothing of the old password lives on, neither a sign-in that was under way nor
    // the failed tries that led to the reset.
    store.revokeAll();
    failures.clear();
    remember(request, reply);
    return { ok: true, sessionKey: issueSession(request, reply) } satisfies SessionIssued;
  });

  /** A browser the password was typed in before has tries of its own; any other shares those of its address. */
  const throttledAs = (request: FastifyRequest): string => {
    const known = knownBrowser(request.cookies[knownCookie], getSetting<string>(db, PASSWORD_KEY));
    return known === null ? throttleKey(request.ip) : `browser ${known}`;
  };
  /** From now on this browser is known: the right password was typed in it. */
  const remember = (request: FastifyRequest, reply: FastifyReply) => {
    const passwordHash = getSetting<string>(db, PASSWORD_KEY)!;
    if (knownBrowser(request.cookies[knownCookie], passwordHash) !== null) return;
    reply.setCookie(knownCookie, newKnownBrowser(passwordHash), {
      httpOnly: true,
      sameSite: 'strict',
      secure: isSecure(request),
      path: '/api/auth',
      maxAge: KNOWN_BROWSER_S,
    });
  };

  /**
   * Refuses with 429 (and Retry-After) while this address is blocked for its failed tries. Never for
   * another address's: a stranger who guesses must not close the sign-in for everyone.
   */
  const assertNotThrottled = (request: FastifyRequest, reply: FastifyReply) => {
    const now = Date.now();
    const entry = failures.get(throttledAs(request));
    const blockedUntil = entry && entry.count >= MAX_FAILURES ? entry.since + FAILURE_WINDOW_MS : 0;
    if (blockedUntil > now) {
      const minutes = Math.ceil((blockedUntil - now) / 60_000);
      reply.header('retry-after', String(Math.ceil((blockedUntil - now) / 1000)));
      throw new HttpError(
        429,
        'too_many_attempts',
        `too many failed attempts, try again in ${minutes} minute${minutes === 1 ? '' : 's'}`,
      );
    }
  };

  /** Counted before the password is checked, so that many tries at once get no further than one by one. */
  const recordTry = (request: FastifyRequest) => {
    const now = Date.now();
    const key = throttledAs(request);
    const entry = failures.get(key);
    const fresh = !entry || now - entry.since >= FAILURE_WINDOW_MS;
    if (fresh && failures.size >= MAX_TRACKED_CLIENTS) {
      for (const [ip, e] of failures) if (now - e.since >= FAILURE_WINDOW_MS) failures.delete(ip);
      // Still full: the oldest makes room, so that a crowd of addresses cannot fill the memory.
      const [oldest] = failures.keys();
      if (oldest !== undefined && failures.size >= MAX_TRACKED_CLIENTS) failures.delete(oldest);
    }
    const count = fresh ? 1 : entry.count + 1;
    // The block lasts its full time from the try that reached the limit.
    failures.set(key, { count, since: fresh || count >= MAX_FAILURES ? now : entry.since });
  };

  const forgetTries = (request: FastifyRequest) => {
    failures.delete(throttledAs(request));
  };

  app.post('/api/auth/login', async (request, reply) => {
    // An agent that guesses must not use up the tries of the person; its session would be refused anyway.
    if (await containers.hasConfirmed(request.raw.socket.remoteAddress))
      throw new HttpError(403, 'login_from_container', LOGIN_FROM_CONTAINER_MESSAGE);
    const { password, code } = LoginBody.parse(request.body);
    const stored = getSetting<string>(db, PASSWORD_KEY);
    if (!stored) throw new HttpError(409, 'setup_required', 'run first-time setup first');

    assertNotThrottled(request, reply);
    recordTry(request);
    if (!(await verify(stored, password))) throw new HttpError(401, 'invalid_password', 'invalid password');
    // The try still counts: whoever has the password must not get to guess codes without an end.
    if (secondStepOn(db)) {
      if (!code) throw new HttpError(401, SECOND_STEP_REQUIRED, 'enter the code from your authenticator app');
      if (!takeSecondStep(db, code)) throw wrongCode(401);
    }
    forgetTries(request);
    remember(request, reply);
    return { ok: true, sessionKey: issueSession(request, reply) } satisfies SessionIssued;
  });

  // Without a password, where the person said that the home network needs none.
  app.post('/api/auth/enter', async (request, reply) => {
    if (await containers.hasOrRefresh(request.raw.socket.remoteAddress))
      throw new HttpError(403, 'login_from_container', LOGIN_FROM_CONTAINER_MESSAGE);
    const open = getSetting<string>(db, PASSWORD_KEY) !== undefined && !askAtHome();
    if (!open || !isSurelyFromHome(request)) throw new HttpError(401, 'unauthorized', 'login required');
    return { ok: true, sessionKey: issueSession(request, reply) } satisfies SessionIssued;
  });

  // Changing the password ends every session (other browsers, stolen cookies) and signs this one in again.
  app.post('/api/auth/password', async (request, reply) => {
    const { currentPassword, newPassword } = ChangePasswordBody.parse(request.body);
    const stored = getSetting<string>(db, PASSWORD_KEY);
    if (!stored) throw new HttpError(409, 'setup_required', 'run first-time setup first');
    assertNotThrottled(request, reply);
    recordTry(request);
    if (!(await verify(stored, currentPassword)))
      throw new HttpError(403, 'invalid_password', 'current password is incorrect');
    forgetTries(request);
    setSetting(db, PASSWORD_KEY, await hash(newPassword));
    remember(request, reply);
    store.revokeAll();
    return { ok: true, sessionKey: issueSession(request, reply) } satisfies SessionIssued;
  });

  /** The password once more, for what changes how one signs in. */
  const confirmPassword = async (request: FastifyRequest, reply: FastifyReply, password: string) => {
    const stored = getSetting<string>(db, PASSWORD_KEY);
    if (!stored) throw new HttpError(409, 'setup_required', 'run first-time setup first');
    assertNotThrottled(request, reply);
    recordTry(request);
    if (!(await verify(stored, password)))
      throw new HttpError(403, 'invalid_password', 'current password is incorrect');
  };

  app.get('/api/auth/at-home', async (): Promise<AtHome> => ({ ask: askAtHome() }));
  // To ask again is always safe; not to ask takes the password, and the code where there is one.
  app.put('/api/auth/at-home', async (request, reply): Promise<AtHome> => {
    const { ask, password, code } = SetAtHomeBody.parse(request.body);
    if (!ask) {
      await confirmPassword(request, reply, password ?? '');
      if (secondStepOn(db)) {
        if (!code)
          throw new HttpError(403, SECOND_STEP_REQUIRED, 'enter the code from your authenticator app');
        if (!takeSecondStep(db, code)) throw wrongCode(403);
      }
      forgetTries(request);
    }
    setSetting(db, ASK_AT_HOME_KEY, ask);
    return { ask };
  });

  let offered: { secret: string; until: number } | null = null;

  app.get('/api/auth/second-step', async (): Promise<SecondStepStatus> => secondStepStatus(db));

  app.post('/api/auth/second-step/offer', async (request, reply): Promise<SecondStepOffer> => {
    const { password } = OfferSecondStepBody.parse(request.body);
    await confirmPassword(request, reply, password);
    forgetTries(request);
    if (secondStepOn(db)) throw conflict('the second step is on already');
    const secret = newSecret();
    offered = { secret, until: Date.now() + OFFER_MS };
    const issuer = encodeURIComponent(config.instanceName ? `Emberline ${config.instanceName}` : 'Emberline');
    return { secret, uri: `otpauth://totp/${issuer}:admin?secret=${secret}&issuer=${issuer}` };
  });

  // The other browsers signed in without a second step, so they do it again with one.
  app.post('/api/auth/second-step', async (request): Promise<SecondStepTurnedOn> => {
    const { code } = TurnOnSecondStepBody.parse(request.body);
    if (secondStepOn(db)) throw conflict('the second step is on already');
    if (!offered || offered.until < Date.now())
      throw new HttpError(409, 'offer_over', 'this took too long: start again');
    const recoveryCodes = turnOnSecondStep(db, offered.secret, code);
    if (!recoveryCodes) throw wrongCode(400);
    offered = null;
    for (const { id, current } of store.list(sessionToken(request))) if (!current) store.end(id);
    return { status: secondStepStatus(db), recoveryCodes };
  });

  app.post('/api/auth/second-step/off', async (request, reply): Promise<SecondStepStatus> => {
    const { password, code } = TurnOffSecondStepBody.parse(request.body);
    await confirmPassword(request, reply, password);
    if (!takeSecondStep(db, code)) throw wrongCode(403);
    forgetTries(request);
    turnOffSecondStep(db);
    return secondStepStatus(db);
  });

  // For a copy kept apart from the backups, whose secrets nothing else opens.
  app.post('/api/auth/secrets-key', async (request, reply): Promise<SecretsKeyResponse> => {
    const { password, code } = SecretsKeyBody.parse(request.body);
    await confirmPassword(request, reply, password);
    if (secondStepOn(db)) {
      if (!code) throw new HttpError(403, SECOND_STEP_REQUIRED, 'enter the code from your authenticator app');
      if (!takeSecondStep(db, code)) throw wrongCode(403);
    }
    forgetTries(request);
    request.log.info('the secrets key was downloaded');
    void reply.header('cache-control', 'no-store');
    return { key: installedSecretsKey().toString('base64') };
  });

  app.post('/api/auth/logout', async (request, reply) => {
    store.revoke(sessionToken(request));
    reply.clearCookie(plainCookie, { path: '/' });
    if (request.cookies[secureCookie] !== undefined) {
      reply.clearCookie(secureCookie, { path: '/', secure: true });
    }
    return { ok: true };
  });

  app.get('/api/auth/sessions', async (request): Promise<SignIn[]> => store.list(sessionToken(request)));

  // One that is gone already is what was asked for.
  app.delete<{ Params: { id: string } }>('/api/auth/sessions/:id', async (request): Promise<SignIn[]> => {
    store.end(request.params.id);
    return store.list(sessionToken(request));
  });

  return store;
}

const wrongCode = (status: number) =>
  new HttpError(
    status,
    INVALID_CODE,
    'this code is not right: check that the clocks of your phone and of the server agree, and take the newest code',
  );

function hostAllowList(config: CoreConfig): (host: string) => boolean {
  const names = new Set(['localhost', ...config.allowedHosts]);
  // The runner reaches core by the hook URL's name and, for the git gateway, by that URL's name.
  for (const url of [config.hookUrl, config.gitGatewayUrl]) {
    try {
      if (url) names.add(normalizeHostName(new URL(url).host));
    } catch {
      // an unparsable URL adds nothing
    }
  }
  const any = names.has('*');
  return (host) => {
    if (any || host === '') return true;
    const name = normalizeHostName(host);
    return isIP(name) !== 0 || names.has(name);
  };
}

function sameHost(origin: string, host: string): boolean {
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}
