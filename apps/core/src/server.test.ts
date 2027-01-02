import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { Socket } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Writable } from 'node:stream';
import { gunzipSync, gzipSync } from 'node:zlib';
import { HealthResponse } from '@emberline/protocol';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { SessionStore } from './auth/sessions.js';
import {
  containerIdOf,
  type CoreConfig,
  DEFAULT_PREVIEW_PORTS,
  loadConfig,
  parseAllowedHosts,
} from './config.js';
import { sessions, settings } from './db/schema.js';
import {
  authHeaders,
  CSRF,
  createTestApp,
  sessionFrom,
  setupAndLogin,
  type TestApp,
  wsProtocols,
} from './test-utils.js';
import { appCsp, MAX_APP_CSP_BYTES, previewFrameTooLong, previewPortList } from './security-headers.js';
import { rmTemp } from './test-rm.js';

let t: TestApp | undefined;
afterEach(async () => {
  await t?.close();
  t = undefined;
});

describe('core server', () => {
  it('serves a public health check', async () => {
    t = await createTestApp();
    const res = await t.app.inject({ url: '/api/health' });
    expect(res.statusCode).toBe(200);
    expect(HealthResponse.parse(res.json()).status).toBe('ok');
  });

  it('serves the web UI with SPA fallback but keeps API 404s as JSON', async () => {
    const webDir = mkdtempSync(path.join(tmpdir(), 'web-'));
    writeFileSync(path.join(webDir, 'index.html'), '<h1>ember</h1>');
    try {
      t = await createTestApp({ webDir });
      expect((await t.app.inject({ url: '/' })).body).toContain('ember');
      expect((await t.app.inject({ url: '/terminals/42' })).body).toContain('ember');
      const cookie = await setupAndLogin(t.app);
      const api = await t.app.inject({ url: '/api/nope', headers: { cookie } });
      expect(api.statusCode).toBe(404);
      expect(api.json()).toMatchObject({ error: 'not_found' });
    } finally {
      rmTemp(webDir);
    }
  });
});

it('sends the small copy of a built file, which the browser may keep', async () => {
  const webDir = mkdtempSync(path.join(tmpdir(), 'web-'));
  mkdirSync(path.join(webDir, 'assets'));
  writeFileSync(path.join(webDir, 'index.html'), '<h1>ember</h1>');
  writeFileSync(path.join(webDir, 'assets', 'app-1a.js'), 'let a;');
  writeFileSync(path.join(webDir, 'assets', 'app-1a.js.gz'), gzipSync('let a;'));
  try {
    t = await createTestApp({ webDir });
    const get = (url: string, encoding = 'gzip, deflate') =>
      t!.app.inject({ url, headers: { 'accept-encoding': encoding } });
    const small = await get('/assets/app-1a.js');
    expect(small.headers).toMatchObject({
      'content-encoding': 'gzip',
      'content-type': expect.stringContaining('javascript'),
      'cache-control': 'public, max-age=31536000, immutable',
    });
    expect(gunzipSync(small.rawPayload).toString()).toBe('let a;');
    expect((await get('/assets/app-1a.js', 'identity')).body).toBe('let a;');
    for (const url of ['/', '/projects/x/tasks'])
      expect((await get(url)).headers['cache-control'], url).toBe('no-cache');
    // A file of the version before: a page in its place would be kept as that file.
    const gone = await get('/assets/app-0f.js');
    expect(gone.statusCode).toBe(404);
    expect(gone.headers['cache-control']).toBeUndefined();
  } finally {
    rmTemp(webDir);
  }
});

describe('host allow-list (DNS rebinding)', () => {
  const webDirWithIndex = () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'web-'));
    writeFileSync(path.join(dir, 'index.html'), '<h1>ember</h1>');
    return dir;
  };

  it('answers 421 to unknown host names on API, SPA, setup and metrics', async () => {
    const webDir = webDirWithIndex();
    try {
      t = await createTestApp({ webDir });
      process.env.EMBERLINE_METRICS_TOKEN = 'scrape-secret';
      for (const url of ['/api/health', '/', '/metrics']) {
        const res = await t.app.inject({ url, headers: { host: 'evil.example:7420' } });
        expect(res.statusCode, url).toBe(421);
        expect(res.body).toContain('EMBERLINE_ALLOWED_HOSTS');
      }
      const setup = await t.app.inject({
        method: 'POST',
        url: '/api/auth/setup',
        headers: { ...CSRF, host: 'evil.example' },
        payload: { password: 'long enough password' },
      });
      expect(setup.statusCode).toBe(421);
    } finally {
      delete process.env.EMBERLINE_METRICS_TOKEN;
      rmTemp(webDir);
    }
  });

  it.each([
    '192.168.1.20:7420',
    '[::1]:7420',
    '[fe80::1]',
    'localhost:7420',
    'LOCALHOST.:7420',
    'core:7420',
    '10.0.0.5',
  ])('lets %s through', async (host) => {
    t = await createTestApp({ hookUrl: 'http://core:7420' });
    expect((await t.app.inject({ url: '/api/health', headers: { host } })).statusCode).toBe(200);
  });

  it("lets the git gateway URL's host through", async () => {
    t = await createTestApp({ hookUrl: 'http://core:7420', gitGatewayUrl: 'http://emberline-core:7420' });
    expect(
      (await t.app.inject({ url: '/api/health', headers: { host: 'emberline-core:7420' } })).statusCode,
    ).toBe(200);
    expect(
      (await t.app.inject({ url: '/api/health', headers: { host: 'other-core:7420' } })).statusCode,
    ).toBe(421);
  });

  it('allows names from EMBERLINE_ALLOWED_HOSTS and "*" disables the check', async () => {
    t = await createTestApp({ allowedHosts: ['emberline.lan'] });
    expect(
      (await t.app.inject({ url: '/api/health', headers: { host: 'Emberline.LAN:8080' } })).statusCode,
    ).toBe(200);
    expect((await t.app.inject({ url: '/api/health', headers: { host: 'other.lan' } })).statusCode).toBe(421);
    await t.close();
    t = await createTestApp({ allowedHosts: ['*'] });
    expect(
      (await t.app.inject({ url: '/api/health', headers: { host: 'anything.example' } })).statusCode,
    ).toBe(200);
  });

  it('checks X-Forwarded-Host instead of Host when behind a trusted proxy', async () => {
    t = await createTestApp({ trustProxy: ['127.0.0.1'], allowedHosts: ['emberline.lan'] });
    const get = (forwarded: string) =>
      t!.app.inject({ url: '/api/health', headers: { host: 'core:7420', 'x-forwarded-host': forwarded } });
    expect((await get('evil.example')).statusCode).toBe(421);
    expect((await get('emberline.lan')).statusCode).toBe(200);
  });

  it('names the proxy to trust when one it does not know sends a visitor', async () => {
    t = await createTestApp({ allowedHosts: ['emberline.lan'] });
    const res = await t.app.inject({
      url: '/api/health',
      remoteAddress: '172.18.0.9',
      headers: { host: 'core:7420', 'x-forwarded-host': 'emberline.lan' },
    });
    expect([res.statusCode, res.json().message]).toEqual([
      421,
      expect.stringContaining('EMBERLINE_TRUST_PROXY to the address of your proxy, 172.18.0.9'),
    ]);
  });

  it('parses EMBERLINE_ALLOWED_HOSTS from the environment', () => {
    expect(loadConfig({ EMBERLINE_ALLOWED_HOSTS: ' a.lan, B.lan. ,,*' }).allowedHosts).toEqual([
      'a.lan',
      'b.lan',
      '*',
    ]);
    expect(loadConfig({}).allowedHosts).toEqual([]);
  });

  it('reduces EMBERLINE_ALLOWED_HOSTS entries pasted as URLs to the host name and ignores the rest', () => {
    const parsed = parseAllowedHosts(
      'https://Emberline.Example.com:8443/app?x=1, http://user@nas.lan/, core_1:7420, [::1]:7420, nas2.lan/, has space, bad!name, https://, -dash.lan, a..b',
    );
    expect(parsed.hosts).toEqual(['emberline.example.com', 'nas.lan', 'core_1', '::1', 'nas2.lan']);
    expect(parsed.ignored).toEqual(['has space', 'bad!name', 'https://', '-dash.lan', 'a..b']);
    expect(loadConfig({ EMBERLINE_ALLOWED_HOSTS: 'https://emberline.example.com/' }).allowedHosts).toEqual([
      'emberline.example.com',
    ]);
  });

  it('refuses WebSocket upgrades without an Origin header, even with a valid cookie', async () => {
    t = await createTestApp();
    const cookie = await setupAndLogin(t.app);
    const address = await t.app.listen({ port: 0, host: '127.0.0.1' });
    const status = await new Promise<number>((resolve) => {
      const ws = new WebSocket(`${address.replace('http', 'ws')}/api/events`, { headers: { cookie } });
      ws.once('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
      ws.once('open', () => {
        ws.close();
        resolve(101);
      });
      ws.once('error', () => undefined);
    });
    expect(status).toBe(403);
  });
});

describe('hardening', () => {
  it('sends security headers and a CSP on the web UI', async () => {
    const webDir = mkdtempSync(path.join(tmpdir(), 'web-'));
    writeFileSync(path.join(webDir, 'index.html'), '<h1>ember</h1>');
    try {
      t = await createTestApp({ webDir });
      const page = await t.app.inject({ url: '/' });
      expect(page.headers['content-security-policy']).toContain("frame-ancestors 'self'");
      expect(page.headers['content-security-policy']).toContain("object-src 'none'");
      expect(page.headers['x-content-type-options']).toBe('nosniff');
      const api = await t.app.inject({ url: '/api/health' });
      expect(api.headers['x-content-type-options']).toBe('nosniff');
      expect(api.headers['referrer-policy']).toBe('same-origin');
    } finally {
      rmTemp(webDir);
    }
  });

  /** `http://<h>:<port>` for every port from `from` to `to`, space-separated. */
  const portSources = (h: string, from = 4300, to = 4349) =>
    Array.from({ length: to - from + 1 }, (_, i) => `http://${h}:${from + i}`).join(' ');

  it('lets the web UI frame previews on its own host only, only on the preview ports', async () => {
    const webDir = mkdtempSync(path.join(tmpdir(), 'web-'));
    writeFileSync(path.join(webDir, 'index.html'), '<h1>ember</h1>');
    const saved = process.env.EMBERLINE_PREVIEW_HOST;
    try {
      delete process.env.EMBERLINE_PREVIEW_HOST;
      t = await createTestApp({ webDir });
      const frameSrc = async (host: string) => {
        const page = await t!.app.inject({ url: '/', headers: { host } });
        return /frame-src ([^;]*)/.exec(String(page.headers['content-security-policy']))?.[1];
      };
      expect(await frameSrc('192.168.1.20:7420')).toBe(`'self' ${portSources('192.168.1.20')}`);
      expect(await frameSrc('localhost:7497')).toBe(`'self' ${portSources('localhost')}`);
      // CSP host sources cannot name an IPv6 literal: the scheme source instead (the panel says so).
      expect(await frameSrc('[::1]:7420')).toBe("'self' http:");
      // A malformed Host never reaches the policy.
      expect(appCsp("evil; script-src 'unsafe-inline'", DEFAULT_PREVIEW_PORTS)).toContain(
        "frame-src 'self';",
      );
      expect(appCsp(undefined, DEFAULT_PREVIEW_PORTS)).toContain("frame-src 'self';");
      process.env.EMBERLINE_PREVIEW_HOST = 'http://previews.lan/';
      expect(await frameSrc('192.168.1.20:7420')).toBe(`'self' ${portSources('previews.lan')}`);
      process.env.EMBERLINE_PREVIEW_HOST = 'javascript:alert(1)';
      expect(await frameSrc('192.168.1.20:7420')).toBe("'self'");
    } finally {
      if (saved === undefined) delete process.env.EMBERLINE_PREVIEW_HOST;
      else process.env.EMBERLINE_PREVIEW_HOST = saved;
      rmTemp(webDir);
    }
  });

  it('lists the configured preview ranges once each, and falls back to any port above 100 ports', async () => {
    const webDir = mkdtempSync(path.join(tmpdir(), 'web-'));
    writeFileSync(path.join(webDir, 'index.html'), '<h1>ember</h1>');
    const saved = process.env.EMBERLINE_PREVIEW_HOST;
    try {
      delete process.env.EMBERLINE_PREVIEW_HOST;
      const frameSrc = async (previewPorts: CoreConfig['previewPorts']) => {
        t = await createTestApp({ webDir, previewPorts, allowedHosts: ['h'] });
        const page = await t.app.inject({ url: '/', headers: { host: 'h:7420' } });
        await t.close();
        t = undefined;
        return /frame-src ([^;]*)/.exec(String(page.headers['content-security-policy']))?.[1];
      };
      expect(
        await frameSrc({ runner: { first: 4300, last: 4301 }, docker: { first: 4325, last: 4325 } }),
      ).toBe("'self' http://h:4300 http://h:4301 http://h:4325");
      expect(
        await frameSrc({ runner: { first: 4300, last: 5300 }, docker: { first: 5400, last: 5400 } }),
      ).toBe("'self' http://h:*");
      // Exactly 100 ports are still listed; overlapping ranges count each port once.
      expect(
        previewPortList({ runner: { first: 4300, last: 4349 }, docker: { first: 4350, last: 4399 } }),
      ).toHaveLength(100);
      expect(
        previewPortList({ runner: { first: 4300, last: 4302 }, docker: { first: 4301, last: 4303 } }),
      ).toEqual([4300, 4301, 4302, 4303]);
      expect(
        previewPortList({ runner: { first: 4300, last: 4349 }, docker: { first: 4350, last: 4400 } }),
      ).toBeNull();
    } finally {
      if (saved === undefined) delete process.env.EMBERLINE_PREVIEW_HOST;
      else process.env.EMBERLINE_PREVIEW_HOST = saved;
      rmTemp(webDir);
    }
  });

  it('falls back to any port when listing them would make the policy too long for a proxy header buffer', () => {
    const saved = process.env.EMBERLINE_PREVIEW_HOST;
    try {
      delete process.env.EMBERLINE_PREVIEW_HOST;
      const frameSrc = (host: string, previewPorts: CoreConfig['previewPorts']) =>
        /frame-src ([^;]*)/.exec(appCsp(host, previewPorts))?.[1];
      const longHost = 'previews-of-the-emberline-instance.example.internal'; // 51 characters
      const wide = { runner: { first: 4300, last: 4349 }, docker: { first: 4350, last: 4399 } };
      // 100 ports on a long host name: about 6 KB listed, more than nginx's default 4 KB header buffer.
      expect(frameSrc(`${longHost}:7420`, wide)).toBe(`'self' http://${longHost}:*`);
      expect(appCsp(`${longHost}:7420`, wide).length).toBeLessThanOrEqual(MAX_APP_CSP_BYTES);
      // The same ports on a short host name, and the default ranges on a long one, are still listed.
      expect(frameSrc('h:7420', wide)).toBe(`'self' ${portSources('h', 4300, 4399)}`);
      const homeHost = 'emberline.home.example.internal';
      expect(frameSrc(`${homeHost}:7420`, DEFAULT_PREVIEW_PORTS)).toBe(`'self' ${portSources(homeHost)}`);
    } finally {
      if (saved === undefined) delete process.env.EMBERLINE_PREVIEW_HOST;
      else process.env.EMBERLINE_PREVIEW_HOST = saved;
    }
  });

  it('says when the listed preview ports would make the policy too long: at start for EMBERLINE_PREVIEW_HOST, else once on the first such page', async () => {
    const webDir = mkdtempSync(path.join(tmpdir(), 'web-'));
    writeFileSync(path.join(webDir, 'index.html'), '<h1>ember</h1>');
    const saved = process.env.EMBERLINE_PREVIEW_HOST;
    const longHost = 'previews-of-the-emberline-instance.home.example.internal'; // 56 characters
    const logs: string[] = [];
    const tooLongWarnings = () =>
      logs.filter((line) => line.includes('every port on the preview host')).map((line) => JSON.parse(line));
    try {
      delete process.env.EMBERLINE_PREVIEW_HOST;
      // The start check (main.ts): the default 50 ports fit on a short host, not on a long one.
      expect(previewFrameTooLong(undefined, DEFAULT_PREVIEW_PORTS, `http://${longHost}/`)).toBe(true);
      expect(previewFrameTooLong(undefined, DEFAULT_PREVIEW_PORTS, 'http://previews.lan/')).toBe(false);
      expect(previewFrameTooLong(undefined, DEFAULT_PREVIEW_PORTS, undefined)).toBe(false);
      // Above 100 ports the policy never lists them: the start warning for that case says so.
      const many = { runner: { first: 4300, last: 5300 }, docker: { first: 5400, last: 5400 } };
      expect(previewFrameTooLong(undefined, many, `http://${longHost}/`)).toBe(false);

      t = await createTestApp({ webDir, allowedHosts: [longHost, 'h'] }, {}, {}, undefined, {
        logger: {
          level: 'warn',
          stream: new Writable({
            write(chunk, _enc, done) {
              logs.push(String(chunk));
              done();
            },
          }),
        },
      });
      const frameSrc = async (host: string) => {
        const page = await t!.app.inject({ url: '/', headers: { host } });
        return /frame-src ([^;]*)/.exec(String(page.headers['content-security-policy']))?.[1];
      };
      expect(await frameSrc('h:7420')).toBe(`'self' ${portSources('h')}`);
      expect(tooLongWarnings()).toEqual([]);
      expect(await frameSrc(`${longHost}:7420`)).toBe(`'self' http://${longHost}:*`);
      expect(await frameSrc(`${longHost}:7420`)).toBe(`'self' http://${longHost}:*`);
      expect(tooLongWarnings()).toHaveLength(1);
      expect(tooLongWarnings()[0]).toMatchObject({ host: `${longHost}:7420` });
      await t.close();
      t = undefined;

      // With EMBERLINE_PREVIEW_HOST, start said it already: no request repeats it.
      logs.length = 0;
      process.env.EMBERLINE_PREVIEW_HOST = `http://${longHost}/`;
      t = await createTestApp({ webDir, allowedHosts: ['h'] }, {}, {}, undefined, {
        logger: {
          level: 'warn',
          stream: new Writable({
            write(chunk, _enc, done) {
              logs.push(String(chunk));
              done();
            },
          }),
        },
      });
      expect(await frameSrc('h:7420')).toBe(`'self' http://${longHost}:*`);
      expect(tooLongWarnings()).toEqual([]);
    } finally {
      if (saved === undefined) delete process.env.EMBERLINE_PREVIEW_HOST;
      else process.env.EMBERLINE_PREVIEW_HOST = saved;
      rmTemp(webDir);
    }
  });

  it("frames previews on the host a trusted proxy forwarded, not the proxy's own Host", async () => {
    const webDir = mkdtempSync(path.join(tmpdir(), 'web-'));
    writeFileSync(path.join(webDir, 'index.html'), '<h1>ember</h1>');
    const saved = process.env.EMBERLINE_PREVIEW_HOST;
    try {
      delete process.env.EMBERLINE_PREVIEW_HOST;
      t = await createTestApp({ webDir, trustProxy: ['127.0.0.1'], allowedHosts: ['emberline.lan'] });
      const page = await t.app.inject({
        url: '/',
        headers: { host: '127.0.0.1:7420', 'x-forwarded-host': 'emberline.lan' },
      });
      expect(/frame-src ([^;]*)/.exec(String(page.headers['content-security-policy']))?.[1]).toBe(
        `'self' ${portSources('emberline.lan')}`,
      );
    } finally {
      if (saved === undefined) delete process.env.EMBERLINE_PREVIEW_HOST;
      else process.env.EMBERLINE_PREVIEW_HOST = saved;
      rmTemp(webDir);
    }
  });

  it('caps request bodies at 1 MiB on routes without a larger limit', async () => {
    t = await createTestApp();
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { ...CSRF, 'content-type': 'application/json' },
      payload: JSON.stringify({ password: 'x'.repeat(2 * 1024 * 1024) }),
    });
    expect(res.statusCode).toBe(413);
  });
});

describe('auth', () => {
  it('requires setup first, then issues a session', async () => {
    t = await createTestApp();
    expect((await t.app.inject({ url: '/api/auth/state' })).json()).toEqual({
      setupRequired: true,
      authenticated: false,
    });
    expect((await t.app.inject({ url: '/api/projects' })).statusCode).toBe(401);

    const cookie = await setupAndLogin(t.app);
    const state = await t.app.inject({ url: '/api/auth/state', headers: { cookie } });
    expect(state.json()).toEqual({ setupRequired: false, authenticated: true });
    expect((await t.app.inject({ url: '/api/projects', headers: { cookie } })).statusCode).toBe(200);
  });

  it('lets only one of two visitors at the same moment choose the password', async () => {
    t = await createTestApp();
    const setUp = (password: string) =>
      t!.app.inject({ method: 'POST', url: '/api/auth/setup', headers: CSRF, payload: { password } });
    const answers = await Promise.all([setUp('first long password'), setUp('second long password')]);
    expect(answers.map((a) => a.statusCode).sort()).toEqual([200, 409]);
  });

  it("does not let Emberline's own containers choose the password", async () => {
    t = await createTestApp({ containerHosts: ['localhost'] });
    const setUp = (remoteAddress: string) =>
      t!.app.inject({
        method: 'POST',
        url: '/api/auth/setup',
        remoteAddress,
        headers: CSRF,
        payload: { password: 'long enough password' },
      });
    const refused = await setUp('127.0.0.1');
    expect(refused.statusCode).toBe(403);
    expect(refused.json()).toMatchObject({ error: 'setup_from_container' });
    expect((await setUp('192.168.1.50')).statusCode).toBe(200);
  });

  it('rejects a second setup and short passwords', async () => {
    t = await createTestApp();
    const short = await t.app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      headers: CSRF,
      payload: { password: 'short' },
    });
    expect(short.statusCode).toBe(400);
    await setupAndLogin(t.app);
    const again = await t.app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      headers: CSRF,
      payload: { password: 'another long password' },
    });
    expect(again.statusCode).toBe(409);
  });

  it('logs in, logs out and throttles repeated failures', async () => {
    t = await createTestApp();
    await setupAndLogin(t.app, 'the right password');
    const login = (password: string) =>
      t!.app.inject({ method: 'POST', url: '/api/auth/login', headers: CSRF, payload: { password } });

    const ok = await login('the right password');
    expect(ok.statusCode).toBe(200);
    const cookie = sessionFrom(ok);

    await t.app.inject({ method: 'POST', url: '/api/auth/logout', headers: authHeaders(cookie) });
    expect((await t.app.inject({ url: '/api/projects', headers: { cookie } })).statusCode).toBe(401);

    for (let i = 0; i < 5; i++) expect((await login('wrong')).statusCode).toBe(401);
    expect((await login('the right password')).statusCode).toBe(429);
  });

  it('counts tries that come at the same moment one by one', async () => {
    t = await createTestApp();
    await setupAndLogin(t.app, 'the right password');
    const wrong = () =>
      t!.app.inject({ method: 'POST', url: '/api/auth/login', headers: CSRF, payload: { password: 'x' } });
    const codes = (await Promise.all(Array.from({ length: 60 }, wrong))).map((r) => r.statusCode);
    expect(codes.filter((code) => code === 401)).toHaveLength(5);
    // Nobody else is locked out by them.
    const other = await t.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      remoteAddress: '192.168.1.50',
      headers: CSRF,
      payload: { password: 'the right password' },
    });
    expect(other.statusCode).toBe(200);
  });

  it("refuses a sign-in from Emberline's own containers, whatever the password", async () => {
    t = await createTestApp({ containerHosts: ['localhost'] });
    const send = (url: string, remoteAddress: string) =>
      t!.app.inject({
        method: 'POST',
        url,
        remoteAddress,
        headers: CSRF,
        payload: { password: 'the right password' },
      });
    await send('/api/auth/setup', '192.168.1.50');
    for (let i = 0; i < 6; i++)
      expect((await send('/api/auth/login', '127.0.0.1')).json().error).toBe('login_from_container');
    expect((await send('/api/auth/login', '192.168.1.50')).statusCode).toBe(200);
  });

  it('changes the password, ending every other session', async () => {
    t = await createTestApp();
    const first = await setupAndLogin(t.app, 'the first password');
    const second = await t.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: CSRF,
      payload: { password: 'the first password' },
    });
    const other = sessionFrom(second);
    const change = (cookie: string, currentPassword: string, newPassword: string) =>
      t!.app.inject({
        method: 'POST',
        url: '/api/auth/password',
        headers: authHeaders(cookie),
        payload: { currentPassword, newPassword },
      });
    expect((await change(first, 'wrong password', 'a brand new password')).statusCode).toBe(403);
    expect((await change(first, 'the first password', 'short')).statusCode).toBe(400);
    const ok = await change(first, 'the first password', 'a brand new password');
    expect(ok.statusCode).toBe(200);
    const fresh = sessionFrom(ok);
    expect((await t.app.inject({ url: '/api/projects', headers: { cookie: other } })).statusCode).toBe(401);
    expect((await t.app.inject({ url: '/api/projects', headers: { cookie: first } })).statusCode).toBe(401);
    expect((await t.app.inject({ url: '/api/projects', headers: { cookie: fresh } })).statusCode).toBe(200);
    const login = (password: string) =>
      t!.app.inject({ method: 'POST', url: '/api/auth/login', headers: CSRF, payload: { password } });
    expect((await login('the first password')).statusCode).toBe(401);
    expect((await login('a brand new password')).statusCode).toBe(200);
  });

  it('uses a Secure __Host- cookie behind an HTTPS proxy (S18)', async () => {
    t = await createTestApp({ trustProxy: ['127.0.0.1'] });
    await setupAndLogin(t.app, 'the right password');
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { ...CSRF, 'x-forwarded-proto': 'https' },
      payload: { password: 'the right password' },
    });
    const cookie = res.cookies.find((c) => c.name === '__Host-emberline_session');
    expect(cookie).toMatchObject({ secure: true, httpOnly: true, path: '/' });
    expect(res.cookies.find((c) => c.name === 'emberline_session')).toBeUndefined();
    const auth = `__Host-emberline_session=${cookie?.value}`;
    // Another site on a neighbouring name can set the plain one.
    const plain = await t.app.inject({
      url: '/api/projects',
      headers: { cookie: `emberline_session=${cookie?.value}`, 'x-forwarded-proto': 'https' },
    });
    expect(plain.statusCode).toBe(401);
    expect((await t.app.inject({ url: '/api/projects', headers: { cookie: auth } })).statusCode).toBe(200);
  });

  it('a named install keeps its sign-in apart from another one on the same host', async () => {
    expect(loadConfig({}).instanceName).toBeUndefined();
    expect(loadConfig({ EMBERLINE_INSTANCE_NAME: '  Test  ' }).instanceName).toBe('Test');
    t = await createTestApp({ instanceName: 'Test' });
    const state = await t.app.inject({ url: '/api/auth/state' });
    expect(state.json()).toMatchObject({ setupRequired: true, instanceName: 'Test' });
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      headers: CSRF,
      payload: { password: 'the right password' },
    });
    expect(res.statusCode).toBe(200);
    // Browsers send cookies to every port of a host: under the usual name this would replace the other's.
    expect(res.cookies.every(({ name }) => /^emberline_session_[0-9a-f]{8}/.test(name))).toBe(true);
    const cookie = res.cookies.find(({ name }) => /^emberline_session_[0-9a-f]{8}$/.test(name));
    expect(cookie).toBeDefined();
    const { app } = t;
    const projects = (name: string) =>
      app.inject({ url: '/api/projects', headers: { cookie: `${name}=${cookie!.value}` } });
    expect((await projects(cookie!.name)).statusCode).toBe(200);
    expect((await projects('emberline_session')).statusCode).toBe(401);
  });

  it('closes open WebSockets when their session logs out (S18)', async () => {
    t = await createTestApp();
    const cookie = await setupAndLogin(t.app);
    const address = await t.app.listen({ port: 0, host: '127.0.0.1' });
    const ws = new WebSocket(`${address.replace('http', 'ws')}/api/events`, wsProtocols(cookie), {
      headers: { cookie, origin: address },
    });
    await new Promise((resolve, reject) => {
      ws.once('open', resolve);
      ws.once('error', reject);
    });
    const closed = new Promise((resolve) => ws.once('close', resolve));
    await t.app.inject({ method: 'POST', url: '/api/auth/logout', headers: authHeaders(cookie) });
    await closed;
    expect(ws.readyState).toBe(WebSocket.CLOSED);
  });

  it('after a password reset beside the running core, ends the old sessions and lets a new password in', async () => {
    t = await createTestApp({ containerId: 'ad5db205a9ce' });
    const state = async (cookie?: string) =>
      (await t!.app.inject({ url: '/api/auth/state', headers: cookie ? { cookie } : {} })).json();
    expect((await state()).containerId).toBeUndefined();
    const cookie = await setupAndLogin(t.app, 'the old password');
    expect((await state(cookie)).containerId).toBeUndefined();
    expect((await state()).containerId).toBe('ad5db205a9ce');
    const login = (password: string) =>
      t!.app.inject({ method: 'POST', url: '/api/auth/login', headers: CSRF, payload: { password } });
    for (let i = 0; i < 5; i++) await login('forgotten');
    expect((await login('forgotten')).statusCode).toBe(429);

    // What reset-password.ts does, from a process of its own.
    t.db.delete(settings).where(eq(settings.key, 'auth.passwordHash')).run();
    t.db.delete(sessions).run();

    expect(await state(cookie)).toMatchObject({ setupRequired: true, authenticated: false });
    await setupAndLogin(t.app, 'the new password');
    expect((await login('the old password')).statusCode).toBe(401);
    expect((await login('the new password')).statusCode).toBe(200);
  });

  it('closes the connections of sessions that another process removed', async () => {
    t = await createTestApp();
    const store = new SessionStore(t.db, 60_000);
    const [kept, removed] = [new Socket(), new Socket()];
    store.bindConnection(store.create(undefined, '127.0.0.1').token, kept);
    const gone = store.create(undefined, '127.0.0.1').token;
    store.bindConnection(gone, removed);
    t.db
      .delete(sessions)
      .where(eq(sessions.id, createHash('sha256').update(gone).digest('hex')))
      .run();
    store.dropRemoved();
    expect([kept.destroyed, removed.destroyed]).toEqual([false, true]);
    kept.destroy();
  });

  it('knows its container only by the short id Docker gives as host name', () => {
    expect(containerIdOf('ad5db205a9ce')).toBe('ad5db205a9ce');
    for (const name of ['core', 'core-7c9d8b6f5-x2x4z', 'ad5db205a9ce; id', 'TRUENAS'])
      expect(containerIdOf(name), name).toBeUndefined();
  });

  it('says how long a throttled client has to wait', async () => {
    t = await createTestApp();
    await setupAndLogin(t.app, 'the right password');
    const login = (password: string) =>
      t!.app.inject({ method: 'POST', url: '/api/auth/login', headers: CSRF, payload: { password } });
    for (let i = 0; i < 5; i++) await login('wrong');
    const blocked = await login('the right password');
    expect(blocked.statusCode).toBe(429);
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    expect(blocked.json().message).toMatch(/try again in \d+ minutes?/);
  });

  it('enforces the CSRF header and same-origin requests', async () => {
    t = await createTestApp({ allowedHosts: ['emberline.local'] });
    const noHeader = await t.app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      payload: { password: 'long enough password' },
    });
    expect(noHeader.statusCode).toBe(403);

    const crossOrigin = await t.app.inject({
      url: '/api/auth/state',
      headers: { origin: 'https://evil.example', host: 'emberline.local' },
    });
    expect(crossOrigin.statusCode).toBe(403);

    const sameOrigin = await t.app.inject({
      url: '/api/auth/state',
      headers: { origin: 'http://emberline.local', host: 'emberline.local' },
    });
    expect(sameOrigin.statusCode).toBe(200);
  });

  it.each(['/%61pi/projects', '/ap%69/projects', '/api/%70rojects'])(
    'decides auth on the matched route, not the raw URL (%s)',
    async (url) => {
      t = await createTestApp();
      await setupAndLogin(t.app);
      const res = await t.app.inject({ url });
      expect(res.statusCode).toBe(401);
    },
  );

  it('rejects absolute-form request targets without a session', async () => {
    t = await createTestApp();
    await setupAndLogin(t.app);
    await t.app.listen({ host: '127.0.0.1', port: 0 });
    const { port } = t.app.server.address() as { port: number };
    const { connect } = await import('node:net');
    const status = await new Promise<string>((resolve, reject) => {
      const socket = connect(port, '127.0.0.1', () => {
        socket.write(
          `GET http://127.0.0.1:${port}/api/projects HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: close\r\n\r\n`,
        );
      });
      let data = '';
      socket.on('data', (chunk) => {
        data += String(chunk);
      });
      socket.on('end', () => resolve(data.split('\r\n')[0] ?? ''));
      socket.on('error', reject);
    });
    expect(status).not.toMatch(/ 200 /);
    expect(status).toMatch(/ 40[0134] /);
  });
});

describe("loadConfig: the ops container's socket and the git gateway's callers", () => {
  const DEFAULT_OPS = '/run/emberline-ops/ptyd.sock';

  it('defaults to the ops service socket', () => {
    expect(loadConfig({}).opsSocket).toBe(DEFAULT_OPS);
  });

  it('an empty EMBERLINE_OPS_SOCKET without EMBERLINE_ALLOW_UNSECURED_RUNNER=1 keeps the default (fail closed)', () => {
    expect(loadConfig({ EMBERLINE_OPS_SOCKET: '' }).opsSocket).toBe(DEFAULT_OPS);
    expect(loadConfig({ EMBERLINE_OPS_SOCKET: '  ' }).opsSocket).toBe(DEFAULT_OPS);
    expect(loadConfig({ EMBERLINE_OPS_SOCKET: '', EMBERLINE_ALLOW_UNSECURED_RUNNER: '0' }).opsSocket).toBe(
      DEFAULT_OPS,
    );
  });

  it('is none only when empty with EMBERLINE_ALLOW_UNSECURED_RUNNER=1 (the dev stack)', () => {
    expect(
      loadConfig({ EMBERLINE_OPS_SOCKET: '', EMBERLINE_ALLOW_UNSECURED_RUNNER: '1' }).opsSocket,
    ).toBeNull();
    // Unset with the dev flag is not "none": only an explicit empty value is.
    expect(loadConfig({ EMBERLINE_ALLOW_UNSECURED_RUNNER: '1' }).opsSocket).toBe(DEFAULT_OPS);
  });

  it('takes an explicit path', () => {
    expect(loadConfig({ EMBERLINE_OPS_SOCKET: '/srv/ops/ptyd.sock' }).opsSocket).toBe('/srv/ops/ptyd.sock');
    expect(
      loadConfig({ EMBERLINE_OPS_SOCKET: '/srv/ops/ptyd.sock', EMBERLINE_ALLOW_UNSECURED_RUNNER: '1' })
        .opsSocket,
    ).toBe('/srv/ops/ptyd.sock');
  });

  it('lets the ops service use the git gateway by default; EMBERLINE_RUNNER_HOSTS overrides it', () => {
    expect(loadConfig({}).runnerHosts).toEqual(['ops']);
    expect(loadConfig({ EMBERLINE_RUNNER_HOSTS: ' ptyd, runner ,' }).runnerHosts).toEqual(['ptyd', 'runner']);
  });
});
