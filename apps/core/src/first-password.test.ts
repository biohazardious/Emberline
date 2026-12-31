import { afterEach, describe, expect, it, vi } from 'vitest';
import { throttleKey } from './auth/throttle-key.js';
import { parseTrustProxy } from './config.js';
import { authHeaders, createTestApp, CSRF, setupAndLogin, type TestApp } from './test-utils.js';

let t: TestApp | undefined;
afterEach(async () => {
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
    for (const trustProxy of [false, true]) {
      t = await createTestApp({ trustProxy });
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

  it('count for a whole IPv6 network, which one visitor has to themself', () => {
    const key = throttleKey('2001:db8:1:2::1');
    expect(throttleKey('2001:0db8:0001:0002:ffff:1:2:3')).toBe(key);
    expect(throttleKey('2001:db8:1:3::1')).not.toBe(key);
    expect(throttleKey('::1')).toBe('0:0:0:0::/64');
    expect(throttleKey('::ffff:192.168.1.5')).toBe('192.168.1.5');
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
  it('takes true, false or a list of proxies, and refuses anything else', () => {
    expect([undefined, '', 'false', 'true', 'TRUE'].map(parseTrustProxy)).toEqual([
      false,
      false,
      false,
      true,
      true,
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
