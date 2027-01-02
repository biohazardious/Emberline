import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ASK_AT_HOME_KEY,
  SETUP_OPEN_MS,
  SETUP_OPENED_KEY,
  setInitialPassword,
} from './auth/first-password.js';
import { throttleKey } from './auth/throttle-key.js';
import { parseTrustProxy } from './config.js';
import { setSetting } from './db/index.js';
import { authHeaders, createTestApp, CSRF, setupAndLogin, type TestApp } from './test-utils.js';

let t: TestApp | undefined;
afterEach(async () => {
  vi.useRealTimers();
  await t?.close();
  t = undefined;
});

const PASSWORD = 'the right password';
const send = (
  url: string,
  remoteAddress: string,
  headers: Record<string, string> = {},
  password = PASSWORD,
) =>
  t!.app.inject({
    method: 'POST',
    url,
    remoteAddress,
    headers: { ...CSRF, ...headers },
    payload: { password },
  });

describe('the first password', () => {
  const stranger = [
    ['from the internet', '203.0.113.9', {}],
    ['from the internet over IPv6', '2001:db8::9', {}],
    ['through a proxy', '127.0.0.1', { 'x-forwarded-for': '203.0.113.9' }],
    [
      'through a proxy that adds to what the visitor wrote',
      '172.18.0.2',
      { 'x-forwarded-for': '192.168.1.5, 203.0.113.9' },
    ],
    ['with an address that is none', '127.0.0.1', { 'x-forwarded-for': 'unknown' }],
  ] as const;

  it.each(stranger)('is refused %s', async (_name, address, headers) => {
    for (const trustProxy of [false, ['127.0.0.1', '172.18.0.0/16']] as const) {
      t = await createTestApp({ trustProxy: trustProxy && [...trustProxy] });
      const state = await t.app.inject({ url: '/api/auth/state', remoteAddress: address, headers });
      expect(state.json().setupRefused).toContain('EMBERLINE_SETUP_FROM_ANYWHERE');
      const res = await send('/api/auth/setup', address, headers);
      expect([res.statusCode, res.json().error]).toEqual([403, 'setup_not_from_home']);
      await t.close();
      t = undefined;
    }
  });

  it.each(['127.0.0.1', '::1', '192.168.1.20', '::ffff:10.0.0.4', '172.18.0.1', '100.101.1.2', 'fd12::4'])(
    'is accepted from %s',
    async (address) => {
      t = await createTestApp();
      const state = await t.app.inject({ url: '/api/auth/state', remoteAddress: address });
      expect(state.json()).not.toHaveProperty('setupRefused');
      expect((await send('/api/auth/setup', address)).statusCode).toBe(200);
    },
  );

  it('can be chosen for an hour after the start, and again for one after a reset', async () => {
    t = await createTestApp();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.advanceTimersByTime(SETUP_OPEN_MS);
    const state = async () => (await t!.app.inject({ url: '/api/auth/state' })).json();
    expect((await state()).setupRefused).toContain('EMBERLINE_INITIAL_PASSWORD');
    const late = await send('/api/auth/setup', '127.0.0.1');
    expect([late.statusCode, late.json().error]).toEqual([403, 'setup_closed']);
    setSetting(t.db, SETUP_OPENED_KEY, Date.now());
    expect(await state()).not.toHaveProperty('setupRefused');
    expect((await send('/api/auth/setup', '127.0.0.1')).statusCode).toBe(200);
  });

  it('comes from the server once, and is changed in Emberline from then on', async () => {
    t = await createTestApp();
    expect(await setInitialPassword(t.db, undefined)).toBe('not_needed');
    expect(await setInitialPassword(t.db, 'short')).toBe('too_short');
    expect(await setInitialPassword(t.db, PASSWORD)).toBe('set');
    expect(await setInitialPassword(t.db, 'another password')).toBe('not_needed');
    expect((await send('/api/auth/login', '192.168.1.20')).statusCode).toBe(200);
  });

  it('is accepted from anywhere when the server says so', async () => {
    t = await createTestApp({ setupFromAnywhere: true });
    expect((await send('/api/auth/setup', '203.0.113.9')).statusCode).toBe(200);
  });
});

describe('too many failed sign-ins', () => {
  const LOGIN = '/api/auth/login';
  const fail = async (address: string, times: number) => {
    for (let i = 0; i < times; i++) await send(LOGIN, address, {}, 'wrong');
  };
  afterEach(() => vi.useRealTimers());

  it('block the address they come from for 15 minutes, and nobody else', async () => {
    t = await createTestApp();
    await send('/api/auth/setup', '192.168.1.20');
    vi.useFakeTimers({ toFake: ['Date'] });
    await fail('203.0.113.9', 4);
    vi.advanceTimersByTime(14 * 60_000);
    // The full time counts from the fifth try, not from the first.
    await fail('203.0.113.9', 1);
    vi.advanceTimersByTime(14 * 60_000);
    expect((await send(LOGIN, '203.0.113.9')).statusCode).toBe(429);
    vi.advanceTimersByTime(60_000);
    expect((await send(LOGIN, '203.0.113.9')).statusCode).toBe(200);
  });

  // A hundred passwords are checked, each slow on purpose.
  it('from many addresses do not close the sign-in for everyone', { timeout: 60_000 }, async () => {
    t = await createTestApp();
    await send('/api/auth/setup', '192.168.1.20');
    for (let i = 1; i <= 20; i++) await fail(`203.0.113.${i}`, 5);
    expect((await send(LOGIN, '192.168.1.21')).statusCode).toBe(200);
  });

  it('do not close it for a browser the password was typed in before', async () => {
    t = await createTestApp();
    const setup = await send('/api/auth/setup', '192.168.1.20');
    const known = setup.cookies.find(({ name }) => name === 'emberline_session_known')!;
    // All of them come through a proxy that core does not know.
    await fail('172.18.0.5', 5);
    expect((await send(LOGIN, '172.18.0.5')).statusCode).toBe(429);
    const cookie = `${known.name}=${known.value}`;
    expect((await send(LOGIN, '172.18.0.5', { cookie })).statusCode).toBe(200);
    expect((await send(LOGIN, '172.18.0.5', { cookie: `${cookie}x` })).statusCode).toBe(429);
    for (let i = 0; i < 5; i++) await send(LOGIN, '10.0.0.9', { cookie }, 'wrong');
    expect((await send(LOGIN, '10.0.0.9', { cookie })).statusCode).toBe(429);
  });

  it('count for a whole IPv6 network, which one visitor has to themself', () => {
    const key = throttleKey('2001:db8:1:2::1');
    expect(throttleKey('2001:0db8:0001:0002:ffff:1:2:3')).toBe(key);
    expect(throttleKey('2001:db8:1:3::1')).not.toBe(key);
    expect(throttleKey('::1')).toBe('0:0:0:0::/64');
    expect(throttleKey('::ffff:192.168.1.5')).toBe('192.168.1.5');
  });
});

describe('the home network without a password', () => {
  const enter = (remoteAddress: string, headers: Record<string, string> = {}) =>
    t!.app.inject({
      method: 'POST',
      url: '/api/auth/enter',
      remoteAddress,
      headers: { ...CSRF, ...headers },
    });
  const state = async (remoteAddress: string) =>
    (await t!.app.inject({ url: '/api/auth/state', remoteAddress })).json();

  it('is open only once the person chose so with the password, and only to the home network', async () => {
    t = await createTestApp();
    const cookie = await setupAndLogin(t.app, PASSWORD);
    const choose = (payload: object) =>
      t!.app.inject({ method: 'PUT', url: '/api/auth/at-home', headers: authHeaders(cookie), payload });
    expect((await enter('192.168.1.30')).statusCode).toBe(401);
    expect((await choose({ ask: false })).statusCode).toBe(403);
    expect((await choose({ ask: false, password: 'wrong' })).statusCode).toBe(403);
    expect((await choose({ ask: false, password: PASSWORD })).json()).toEqual({ ask: false });

    expect(await state('192.168.1.30')).toMatchObject({ authenticated: false, openAtHome: true });
    const entered = await enter('192.168.1.30');
    expect(entered.json()).toMatchObject({ ok: true, sessionKey: expect.any(String) });
    expect(await state('203.0.113.9')).not.toHaveProperty('openAtHome');
    for (const [address, headers] of [
      ['203.0.113.9', {}],
      ['172.18.0.2', { 'x-forwarded-for': '203.0.113.9' }],
      ['172.18.0.2', { 'x-real-ip': '203.0.113.9' }],
      ['172.18.0.2', { 'cf-connecting-ip': '192.168.1.5' }],
    ] as [string, Record<string, string>][])
      expect((await enter(address, headers)).statusCode).toBe(401);

    expect((await choose({ ask: true })).json()).toEqual({ ask: true });
    expect((await enter('192.168.1.30')).statusCode).toBe(401);
  });

  it('is never open to a container of Emberline', async () => {
    t = await createTestApp({ containerHosts: ['localhost'] });
    await send('/api/auth/setup', '192.168.1.20');
    setSetting(t.db, ASK_AT_HOME_KEY, false);
    expect((await enter('127.0.0.1')).statusCode).toBe(403);
    expect(await state('127.0.0.1')).not.toHaveProperty('openAtHome');
  });
});

it('tells only a signed-in person what the health check found', async () => {
  t = await createTestApp();
  const url = '/api/health/deep';
  const stranger = await t.app.inject({ url });
  expect([stranger.statusCode, stranger.json()]).toEqual([503, { status: 'degraded' }]);
  const cookie = await setupAndLogin(t.app);
  const known = await t.app.inject({ url, headers: authHeaders(cookie) });
  expect(known.statusCode).toBe(503);
  expect(known.json().checks.database.ok).toBe(true);
});

describe('EMBERLINE_TRUST_PROXY', () => {
  it('takes a list of proxies, no longer true, and refuses anything else', () => {
    expect([undefined, '', 'false', 'true', 'TRUE'].map(parseTrustProxy)).toEqual([
      false,
      false,
      false,
      false,
      false,
    ]);
    expect(parseTrustProxy('10.0.0.2, 172.18.0.0/16,fd00::/8')).toEqual([
      '10.0.0.2',
      '172.18.0.0/16',
      'fd00::/8',
    ]);
    for (const wrong of ['1', 'yes', '10.0.0.2,proxy']) expect(() => parseTrustProxy(wrong)).toThrow();
  });

  it('believes only the proxies it names', async () => {
    t = await createTestApp({ trustProxy: parseTrustProxy('10.0.0.2') });
    await send('/api/auth/setup', '192.168.1.20');
    const forwarded = { 'x-forwarded-for': '192.168.1.77' };
    // Past the proxy, a made-up address does not hide who fails: the sixth try is refused.
    const codes = [];
    for (let i = 0; i < 6; i++) {
      const headers = { 'x-forwarded-for': `192.168.1.${i + 100}` };
      codes.push((await send('/api/auth/login', '10.0.0.9', headers, 'wrong')).statusCode);
    }
    expect(codes).toEqual([401, 401, 401, 401, 401, 429]);
    for (let i = 0; i < 5; i++) await send('/api/auth/login', '10.0.0.2', forwarded, 'wrong');
    expect((await send('/api/auth/login', '10.0.0.2', forwarded)).statusCode).toBe(429);
    expect(
      (await send('/api/auth/login', '10.0.0.2', { 'x-forwarded-for': '192.168.1.78' })).statusCode,
    ).toBe(200);
  });
});
