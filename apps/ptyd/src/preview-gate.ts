/**
 * The password in front of the previews. ptyd holds every published preview port of the runner itself;
 * the apps listen `offset` ports higher, which nobody outside the containers reaches. A visitor gets
 * through with a cookie from the password page, or because core knows the address: someone there is
 * signed in to Emberline.
 */
import { createHmac, scrypt, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import net from 'node:net';
import os from 'node:os';
import type { Duplex } from 'node:stream';
import type { PreviewGateSettings } from '@emberline/protocol';

const LOGIN_PATH = '/.emberline-preview';
const COOKIE_TTL_S = 30 * 24 * 60 * 60;
/** How long an address stays let in after core named it last. */
const ADDRESS_TTL_MS = 60 * 60_000;
const MAX_ADDRESSES = 1_000;
const RETRY_MS = 15_000;
const CONNECT_TIMEOUT_MS = 5_000;
const MAX_FORM_BYTES = 8 * 1024;
/** Between two wrong passwords, whoever sends them: nobody is locked out, and nobody can guess fast. */
const WRONG_PAUSE_MS = 1_000;
const MAX_WAITING = 20;
const KEY_BYTES = 64;
/** Only for one connection, or about the body, which Node frames itself. */
const HOP_BY_HOP = new Set(['connection', 'keep-alive', 'proxy-connection', 'upgrade', 'expect']);

/** What `scrypt` makes of the password: its first half proves it, the second one signs the cookies. */
export function gateKey(password: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(password, Buffer.from(salt, 'base64'), KEY_BYTES, (error, key) =>
      error ? reject(error) : resolve(key),
    ),
  );
}

export const plainAddress = (address: string | undefined): string =>
  (address ?? '').toLowerCase().replace(/^::ffff:(?=\d+\.)/, '');

/** The default gateways in `/proc/net/route`: Docker shows one in place of visitors it cannot tell apart. */
export function gatewaysIn(routes: string): string[] {
  return routes.split('\n').flatMap((line) => {
    const [, destination, gateway] = line.trim().split(/\s+/);
    if (destination !== '00000000' || !gateway || !/^[0-9A-F]{8}$/i.test(gateway)) return [];
    return [[...Buffer.from(gateway, 'hex')].reverse().join('.')];
  });
}

/** Whether every visitor from there is one and the same computer. */
function tellsOneApart(address: string): boolean {
  // Kubernetes may show a node in place of whoever comes through it.
  if (!net.isIP(address) || process.env.KUBERNETES_SERVICE_HOST) return false;
  if (address === '::1' || address.startsWith('127.')) return false;
  const own = Object.values(os.networkInterfaces()).flatMap((all) => all ?? []);
  if (own.some((one) => one.address === address)) return false;
  try {
    return !gatewaysIn(readFileSync('/proc/net/route', 'utf8')).includes(address);
  } catch {
    return false;
  }
}

const escape = (text: string): string => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/** An address of this app only. */
const pathOf = (value: string | null | undefined): string =>
  value && /^\/(?![/\\])[\x21-\x7e]*$/.test(value) ? value : '/';

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class PreviewGate {
  private settings: PreviewGateSettings | null = null;
  private key = Buffer.alloc(KEY_BYTES);
  private readonly servers = new Map<number, http.Server>();
  private readonly sockets = new Set<net.Socket>();
  /** Until when an address is let in. */
  private readonly addresses = new Map<string, number>();
  private retry?: NodeJS.Timeout;
  /** One password is checked at a time. */
  private checking: Promise<unknown> = Promise.resolve();
  private waiting = 0;
  private turn: Promise<unknown> = Promise.resolve();

  constructor(private readonly log?: (message: string) => void) {}

  /** Null opens the ports again. Answers with those another program holds, which stay without a password. */
  set(settings: PreviewGateSettings | null): Promise<number[]> {
    const done = this.turn.then(() => this.apply(settings));
    this.turn = done.catch(() => undefined);
    return done;
  }

  private async apply(settings: PreviewGateSettings | null): Promise<number[]> {
    clearInterval(this.retry);
    if (settings?.key !== this.settings?.key) {
      this.addresses.clear();
      for (const socket of this.sockets) socket.destroy();
    }
    this.settings = settings;
    this.key = Buffer.from(settings?.key ?? '', 'base64');
    for (const [port, server] of this.servers)
      if (!settings || port < settings.first || port > settings.last) {
        this.servers.delete(port);
        await new Promise<void>((resolve) => {
          server.close(() => resolve());
          server.closeAllConnections();
        });
      }
    if (!settings) return [];
    const missing = await this.openMissing();
    this.retry = setInterval(() => void this.openMissing(), RETRY_MS);
    this.retry.unref();
    return missing;
  }

  close(): Promise<number[]> {
    return this.set(null);
  }

  /** Lets an address in for a while; not one that several visitors may share. */
  allow(address: string): boolean {
    const plain = plainAddress(address);
    if (!this.settings || !tellsOneApart(plain)) return false;
    this.addresses.delete(plain);
    this.addresses.set(plain, Date.now() + ADDRESS_TTL_MS);
    if (this.addresses.size > MAX_ADDRESSES) this.addresses.delete(this.addresses.keys().next().value!);
    return true;
  }

  private async openMissing(): Promise<number[]> {
    const { settings } = this;
    if (!settings) return [];
    const missing: number[] = [];
    for (let port = settings.first; port <= settings.last; port++) {
      if (this.servers.has(port)) continue;
      const server = this.serverFor(port);
      const held = await new Promise<boolean>((resolve) => {
        server.once('error', () => resolve(false));
        server.listen(port, () => resolve(true));
      });
      if (!held) missing.push(port);
      // It may have been turned off meanwhile.
      else if (this.settings !== settings) server.close();
      else this.servers.set(port, server);
    }
    if (missing.length > 0) this.log?.(`preview ports in use by another program: ${missing.join(', ')}`);
    return missing;
  }

  private serverFor(port: number): http.Server {
    // A long upload or an answer that streams is the app's to end.
    const server = http.createServer({ requestTimeout: 0 }, (req, res) => {
      void this.onRequest(port, req, res).catch(() => res.destroy());
    });
    server.on('error', () => undefined);
    server.on('connection', (socket) => {
      this.sockets.add(socket);
      socket.once('close', () => this.sockets.delete(socket));
    });
    server.on('upgrade', (req, socket, head) => {
      void this.onUpgrade(port, req, socket, head).catch(() => socket.destroy());
    });
    return server;
  }

  // Who gets in

  private sign(expires: string): Buffer {
    return createHmac('sha256', this.key.subarray(KEY_BYTES / 2))
      .update(expires)
      .digest();
  }

  /** Browsers send a cookie to every port, so that of another Emberline here has another name. */
  private cookieName(): string {
    return `emberline_preview_${this.sign('name').toString('hex').slice(0, 8)}`;
  }

  private letsIn(req: IncomingMessage): boolean {
    // Behind a web server every visitor has its address.
    const direct = !req.headers['x-forwarded-for'] && !req.headers.forwarded;
    const until = this.addresses.get(plainAddress(req.socket.remoteAddress)) ?? 0;
    if (direct && until > Date.now()) return true;
    const prefix = `${this.cookieName()}=`;
    return (req.headers.cookie ?? '').split(';').some((part) => {
      const cookie = part.trim();
      if (!cookie.startsWith(prefix)) return false;
      const [expires = '', signature = ''] = cookie.slice(prefix.length).split('.');
      const given = Buffer.from(signature, 'base64url');
      const right = this.sign(expires);
      return (
        given.length === right.length && timingSafeEqual(given, right) && Number(expires) > Date.now() / 1000
      );
    });
  }

  /** Null: too many wait already. */
  private async isPassword(password: string): Promise<boolean | null> {
    if (this.waiting >= MAX_WAITING) return null;
    this.waiting++;
    const { settings, key } = this;
    const check = this.checking.then(async () => {
      const given = await gateKey(password, settings!.salt);
      const half = KEY_BYTES / 2;
      const right = timingSafeEqual(given.subarray(0, half), key.subarray(0, half));
      if (!right) await wait(WRONG_PAUSE_MS);
      return right;
    });
    this.checking = check.catch(() => undefined);
    try {
      return await check;
    } finally {
      this.waiting--;
    }
  }

  // What they get

  private async onRequest(port: number, req: IncomingMessage, res: ServerResponse): Promise<void> {
    const { settings } = this;
    if (!settings) return void res.destroy();
    if (req.method === 'POST' && req.url === LOGIN_PATH) return this.logIn(settings, req, res);
    if (!this.letsIn(req)) return this.ask(settings, req, res, pathOf(req.url));
    const upstream = await this.connect(settings, port);
    if (!upstream) return this.page(settings, res, 502, `<p>${escape(settings.texts.nothing)}</p>`);
    if (res.destroyed) return void upstream.destroy();
    const out = http.request({
      createConnection: () => upstream,
      method: req.method,
      path: req.url,
      headers: [...this.forwarded(req.rawHeaders), 'Connection', 'close'],
    });
    out.on('error', () => {
      if (res.headersSent) res.destroy();
      else this.page(settings, res, 502, `<p>${escape(settings.texts.nothing)}</p>`);
    });
    out.on('response', (answer) => {
      res.writeHead(answer.statusCode ?? 502, answer.statusMessage, withoutHops(answer.rawHeaders));
      answer.on('error', () => res.destroy());
      answer.pipe(res);
    });
    res.on('close', () => out.destroy());
    req.pipe(out);
  }

  private async onUpgrade(port: number, req: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
    const { settings } = this;
    socket.on('error', () => socket.destroy());
    if (!settings || !this.letsIn(req))
      return void socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
    const upstream = await this.connect(settings, port);
    if (!upstream || socket.destroyed) {
      upstream?.destroy();
      return void socket.destroy();
    }
    const lines = [`${req.method} ${req.url} HTTP/1.1`];
    const headers = this.forwarded(req.rawHeaders, false);
    for (let i = 0; i < headers.length; i += 2) lines.push(`${headers[i]}: ${headers[i + 1]}`);
    upstream.write(`${lines.join('\r\n')}\r\n\r\n`, 'latin1');
    upstream.write(head);
    upstream.on('error', () => socket.destroy());
    upstream.on('close', () => socket.destroy());
    socket.on('close', () => upstream.destroy());
    upstream.pipe(socket).pipe(upstream);
  }

  /** The app itself: a command runs in this container, a container preview on the engine. */
  private async connect(settings: PreviewGateSettings, port: number): Promise<net.Socket | null> {
    for (const host of ['localhost', ...(settings.engineHost ? [settings.engineHost] : [])]) {
      const socket = await new Promise<net.Socket | null>((resolve) => {
        const socket = net.connect({ host, port: port + settings.offset, autoSelectFamily: true });
        const give = (result: net.Socket | null) => {
          socket.removeAllListeners('timeout');
          socket.setTimeout(0);
          if (!result) socket.destroy();
          resolve(result);
        };
        socket.on('error', () => give(null));
        socket.setTimeout(CONNECT_TIMEOUT_MS, () => give(null));
        socket.once('connect', () => give(socket));
      });
      if (socket) return socket;
    }
    return null;
  }

  /** Without Emberline's own cookies: the app runs code that agents wrote. */
  private forwarded(raw: readonly string[], dropHops = true): string[] {
    const kept: string[] = [];
    const headers = dropHops ? withoutHops(raw) : raw;
    for (let i = 0; i < headers.length; i += 2) {
      const name = headers[i]!;
      let value = headers[i + 1]!;
      if (name.toLowerCase() === 'cookie') {
        value = value
          .split(';')
          .map((part) => part.trim())
          .filter((part) => !/^(__Host-)?emberline_(session|preview)/i.test(part))
          .join('; ');
        if (!value) continue;
      }
      kept.push(name, value);
    }
    return kept;
  }

  private async logIn(
    settings: PreviewGateSettings,
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> {
    let body = '';
    for await (const chunk of req) {
      body += String(chunk);
      if (body.length > MAX_FORM_BYTES) return void res.writeHead(413, { connection: 'close' }).end();
    }
    const form = new URLSearchParams(body);
    const to = pathOf(form.get('to'));
    const right = await this.isPassword(form.get('password') ?? '');
    if (right === null) return this.ask(settings, req, res, to, 429, settings.texts.busy);
    // The password may have been changed meanwhile.
    if (!right || this.settings?.key !== settings.key)
      return this.ask(settings, req, res, to, 401, settings.texts.wrong);
    const expires = String(Math.floor(Date.now() / 1000) + COOKIE_TTL_S);
    const cookie = `${this.cookieName()}=${expires}.${this.sign(expires).toString('base64url')}`;
    res
      .writeHead(303, {
        location: to,
        'cache-control': 'no-store',
        'set-cookie': `${cookie}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${COOKIE_TTL_S}`,
      })
      .end();
  }

  private ask(
    settings: PreviewGateSettings,
    req: IncomingMessage,
    res: ServerResponse,
    to: string,
    status = 401,
    problem?: string,
  ): void {
    const { texts } = settings;
    // What the app sent on the way is of no use.
    req.resume();
    // The frame in Emberline keeps no cookies, so a password typed there would open nothing.
    if (req.headers['sec-fetch-dest'] === 'iframe')
      return this.page(
        settings,
        res,
        status,
        `<p>${escape(texts.framed)}</p><a href="${escape(to)}" target="_blank" rel="noreferrer">${escape(texts.open)}</a>`,
      );
    this.page(
      settings,
      res,
      status,
      `<form method="post" action="${LOGIN_PATH}"><label for="p">${escape(texts.ask)}</label>` +
        `<input id="p" name="password" type="password" autocomplete="current-password" required autofocus>` +
        `<input type="hidden" name="to" value="${escape(to)}">` +
        `${problem ? `<p role="alert">${escape(problem)}</p>` : ''}<button>${escape(texts.open)}</button></form>`,
    );
  }

  private page(
    { texts, language }: PreviewGateSettings,
    res: ServerResponse,
    status: number,
    main: string,
  ): void {
    res
      .writeHead(status, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'referrer-policy': 'no-referrer',
        'x-content-type-options': 'nosniff',
        'content-security-policy':
          "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'",
      })
      .end(
        `<!doctype html><html lang="${escape(language)}"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escape(texts.title)}</title><style>${STYLE}</style><main><h1>${escape(texts.title)}</h1>${main}</main></html>`,
      );
  }
}

const STYLE =
  ':root{color-scheme:light dark}body{margin:0;min-height:100vh;display:grid;place-items:center;font:16px/1.5 system-ui,sans-serif}main{box-sizing:border-box;width:min(360px,100%);padding:24px}h1{margin:0 0 12px;font-size:20px}form{display:grid;gap:12px}p{margin:0 0 12px}input,button{box-sizing:border-box;width:100%;min-height:44px;padding:8px 12px;font:inherit}';

function withoutHops(raw: readonly string[]): string[] {
  const kept: string[] = [];
  for (let i = 0; i < raw.length; i += 2)
    if (!HOP_BY_HOP.has(raw[i]!.toLowerCase())) kept.push(raw[i]!, raw[i + 1]!);
  return kept;
}
