import http from 'node:http';
import net, { type AddressInfo } from 'node:net';
import type { PreviewGateSettings } from '@emberline/protocol';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { gateKey, gatewaysIn, plainAddress, PreviewGate } from './preview-gate.js';

const SALT = Buffer.from('0123456789abcdef').toString('base64');
const TEXTS = {
  title: 'Preview',
  ask: 'Password for previews',
  open: 'Open',
  wrong: 'Not right <b>.',
  busy: 'Too many.',
  framed: 'Open it in a tab.',
  nothing: 'No preview runs here.',
};

describe('the password in front of the previews', () => {
  let gate: PreviewGate;
  let app: http.Server;
  let port: number;
  let settings: PreviewGateSettings;
  let seen: http.IncomingMessage[];

  const freePort = async (): Promise<number> => {
    const server = net.createServer().listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    const { port: free } = server.address() as AddressInfo;
    await new Promise((resolve) => server.close(resolve));
    return free;
  };
  const url = (path = '/') => `http://127.0.0.1:${port}${path}`;
  const open = (path = '/', init: RequestInit = {}) => fetch(url(path), { redirect: 'manual', ...init });
  const logIn = (password: string, to = '/shop?a=1') =>
    open('/.emberline-preview', { method: 'POST', body: new URLSearchParams({ password, to }) });
  const cookieOf = (res: Response) => res.headers.get('set-cookie')!.split(';')[0]!;

  beforeEach(async () => {
    seen = [];
    app = http.createServer((req, res) => {
      seen.push(req);
      let body = '';
      req.on('data', (chunk) => (body += String(chunk)));
      req.on('end', () => {
        res.writeHead(201, { 'set-cookie': ['a=1', 'b=2'], 'x-app': 'yes' });
        res.end(`app ${req.method} ${req.url} ${body}`);
      });
    });
    app.on('upgrade', (req: http.IncomingMessage, socket: net.Socket) => {
      seen.push(req);
      socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: echo\r\nConnection: Upgrade\r\n\r\n');
      socket.pipe(socket);
    });
    port = await freePort();
    const offset = port > 40_000 ? 65_535 - port : 10_000;
    // An app that listens only on the runner itself is reached as well.
    await new Promise<void>((resolve) => app.listen(port + offset, '127.0.0.1', resolve));
    settings = {
      first: port,
      last: port,
      offset,
      engineHost: null,
      salt: SALT,
      key: (await gateKey('let me in', SALT)).toString('base64'),
      language: 'en',
      texts: TEXTS,
    };
    gate = new PreviewGate();
    expect(await gate.set(settings)).toEqual([]);
  });
  afterEach(async () => {
    await gate.close();
    app.closeAllConnections();
    await new Promise((resolve) => app.close(resolve));
  });

  it('lets nobody through without it, and then everything', async () => {
    const asked = await open('/shop?a=1&b="x"');
    expect(asked.status).toBe(401);
    const page = await asked.text();
    expect(page).toContain('Password for previews');
    expect(page).not.toContain('app GET');
    expect(seen).toEqual([]);

    const wrong = await logIn('let me out');
    expect(wrong.status).toBe(401);
    expect(await wrong.text()).toContain('Not right &#60;b&#62;.');
    expect(wrong.headers.get('set-cookie')).toBeNull();

    const right = await logIn('let me in');
    expect(right.status).toBe(303);
    expect(right.headers.get('location')).toBe('/shop?a=1');
    const cookie = cookieOf(right);
    const answer = await open('/buy?n=2', {
      method: 'POST',
      body: 'three',
      headers: { cookie: `emberline_session=secret; theme=dark; ${cookie}` },
    });
    expect(answer.status).toBe(201);
    expect(answer.headers.getSetCookie()).toEqual(['a=1', 'b=2']);
    expect(await answer.text()).toBe('app POST /buy?n=2 three');
    // The app is code of an agent: it gets neither cookie of Emberline.
    expect(seen[0]!.headers.cookie).toBe('theme=dark');
    expect(seen[0]!.headers.host).toBe(`127.0.0.1:${port}`);
  });

  it('takes the right password when core sends the same settings again meanwhile', async () => {
    const answer = logIn('let me in');
    for (let i = 0; i < 20; i++) {
      await gate.set({ ...settings });
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect((await answer).status).toBe(303);
  });

  it('refuses a cookie that is made up, too old or from before a new password', async () => {
    const cookie = cookieOf(await logIn('let me in'));
    const [name, value] = cookie.split('=') as [string, string];
    const [expires, signature] = value.split('.') as [string, string];
    for (const other of [`${name}=${Number(expires) + 1}.${signature}`, `${name}=${expires}.`, `${name}=x`])
      expect((await open('/', { headers: { cookie: other } })).status).toBe(401);
    expect((await open('/', { headers: { cookie } })).status).toBe(201);
    await gate.set({ ...settings, key: (await gateKey('another one', SALT)).toString('base64') });
    // What was open is closed, which the client may only see now.
    const again = () => open('/', { headers: { cookie } });
    expect((await again().catch(again)).status).toBe(401);
  });

  it('never leads to another site', async () => {
    for (const to of ['//evil.example', 'https://evil.example', '/\\evil.example', '/a\r\nx: y'])
      expect((await logIn('let me in', to)).headers.get('location')).toBe('/');
  });

  it('passes a web socket on, and only to those let in', async () => {
    const upgrade = (cookie?: string) =>
      new Promise<string>((resolve, reject) => {
        const socket = net.connect(port, '127.0.0.1');
        let got = '';
        socket.on('error', reject);
        socket.on('close', () => resolve(got));
        socket.on('data', (chunk) => {
          got += String(chunk);
          if (got.includes('101') && !got.includes('ping')) socket.write('ping');
          if (got.includes('ping')) socket.destroy();
        });
        socket.write(
          `GET /live HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: echo\r\n${cookie ? `Cookie: ${cookie}\r\n` : ''}\r\n`,
        );
      });
    expect(await upgrade()).toMatch(/^HTTP\/1\.1 401/);
    expect(seen).toEqual([]);
    expect(await upgrade(cookieOf(await logIn('let me in')))).toContain('ping');
    expect(seen[0]!.headers.cookie).toBeUndefined();
  });

  it('asks in a tab of its own where a frame could not keep the cookie', async () => {
    const page = await (await open('/', { headers: { 'sec-fetch-dest': 'iframe' } })).text();
    expect(page).toContain('Open it in a tab.');
    expect(page).not.toContain('<form');
  });

  it('says so when no app runs, holds the port, and gives it back when it is turned off', async () => {
    const cookie = cookieOf(await logIn('let me in'));
    await new Promise<void>((resolve) => {
      app.close(() => resolve());
      app.closeAllConnections();
    });
    const answer = await open('/', { headers: { cookie } });
    expect(answer.status).toBe(502);
    expect(await answer.text()).toContain('No preview runs here.');

    const other = net.createServer();
    const listens = () =>
      new Promise<boolean>((resolve) => {
        other.once('error', () => resolve(false));
        other.listen(port, () => resolve(true));
      });
    expect(await listens()).toBe(false);
    await gate.set(null);
    expect(await listens()).toBe(true);
    expect(await gate.set(settings)).toEqual([port]);
    await new Promise((resolve) => other.close(resolve));
    expect(await gate.set(settings)).toEqual([]);
  });

  it('lets no address in that several visitors may share', () => {
    expect(gate.allow('127.0.0.1')).toBe(false);
    expect(gate.allow('::ffff:127.0.0.1')).toBe(false);
    expect(gate.allow('not an address')).toBe(false);
    expect(gate.allow('203.0.113.9')).toBe(true);
    expect(plainAddress('::ffff:10.0.0.5')).toBe('10.0.0.5');
    const routes = 'Iface\tDestination\tGateway\neth0\t00000000\t010012AC\neth0\t000012AC\t00000000\n';
    expect(gatewaysIn(routes)).toEqual(['172.18.0.1']);
  });
});
