import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSetting, setSetting } from '../db/index.js';
import { settings } from '../db/schema.js';
import { createTestApp, CSRF, type TestApp } from '../test-utils.js';
import { installedSecretsKey } from '../secrets/box.js';
import { base32, codeAt, SECOND_STEP_KEY, stepOf } from './second-step.js';

const PASSWORD = 'the right password';

describe('codes of an authenticator app', () => {
  it('are those of RFC 6238', () => {
    const secret = base32(Buffer.from('12345678901234567890'));
    expect(secret).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    const at = (seconds: number) => codeAt(secret, stepOf(seconds * 1000));
    expect([59, 1111111109, 1234567890, 20000000000].map(at)).toEqual([
      '287082',
      '081804',
      '005924',
      '353130',
    ]);
  });
});

describe('the second step of a sign-in', () => {
  let t: TestApp;
  let headers: Record<string, string>;

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2027-01-10T12:00:00Z') });
    t = await createTestApp();
    await t.app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      headers: CSRF,
      payload: { password: PASSWORD },
    });
    headers = await signedIn();
  });
  afterEach(async () => {
    await t.close();
    vi.useRealTimers();
  });

  const later = () => vi.setSystemTime(Date.now() + 30_000);
  const login = (code?: string, remoteAddress = '127.0.0.1') =>
    t.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: CSRF,
      remoteAddress,
      payload: { password: PASSWORD, ...(code === undefined ? {} : { code }) },
    });
  const signedIn = async (code?: string) => {
    const res = await login(code);
    expect(res.statusCode).toBe(200);
    const cookie = res.cookies.map(({ name, value }) => `${name}=${value}`).join('; ');
    return { cookie, 'x-emberline-csrf': res.json().sessionKey as string };
  };
  const post = (url: string, payload: object) =>
    t.app.inject({ method: 'POST', url: `/api/auth/second-step${url}`, headers, payload });
  const turnOn = async () => {
    const offer = await post('/offer', { password: PASSWORD });
    const { secret, uri } = offer.json();
    expect(uri).toBe(`otpauth://totp/Emberline:admin?secret=${secret}&issuer=Emberline`);
    const now = () => codeAt(secret, stepOf(Date.now()));
    const res = await post('', { code: now() });
    expect(res.statusCode).toBe(200);
    return { now, secret: secret as string, recovery: res.json().recoveryCodes as string[] };
  };

  it('is off at first, and needs the password and a right code to be turned on', async () => {
    expect((await post('', { code: '123456' })).statusCode).toBe(409);
    expect((await post('/offer', { password: 'a wrong password' })).statusCode).toBe(403);
    await post('/offer', { password: PASSWORD });
    expect((await post('', { code: 'nonsense' })).json().error).toBe('invalid_code');
    expect((await login()).statusCode).toBe(200);
  });

  it('asks for a code after the right password only, and takes each code once', async () => {
    const other = await signedIn();
    const { now, secret } = await turnOn();
    const sessions = (h: Record<string, string>) => t.app.inject({ url: '/api/auth/sessions', headers: h });
    expect((await sessions(other)).statusCode).toBe(401);
    expect((await sessions(headers)).statusCode).toBe(200);
    expect(JSON.stringify(t.db.select().from(settings).all())).not.toContain(secret);

    expect((await login()).json().error).toBe('second_step_required');
    // The code that turned it on is used up.
    expect((await login(now())).json().error).toBe('invalid_code');
    later();
    const code = now();
    await signedIn(`${code.slice(0, 3)} ${code.slice(3)}`);
    expect((await login(code)).json().error).toBe('invalid_code');
  });

  it('guards the secrets key, with the password alone while it is off', async () => {
    const key = (payload: object) =>
      t.app.inject({ method: 'POST', url: '/api/auth/secrets-key', headers, payload });
    expect((await key({ password: 'a wrong password' })).json().error).toBe('invalid_password');
    const given = await key({ password: PASSWORD });
    expect(given.json()).toEqual({ key: installedSecretsKey().toString('base64') });
    expect(given.headers['cache-control']).toBe('no-store');
    const { now } = await turnOn();
    later();
    expect((await key({ password: PASSWORD })).json().error).toBe('second_step_required');
    expect((await key({ password: PASSWORD, code: '000' })).json().error).toBe('invalid_code');
    expect((await key({ password: PASSWORD, code: now() })).statusCode).toBe(200);
  });

  it('counts wrong and missing codes as failed tries', async () => {
    const { now } = await turnOn();
    later();
    for (const code of [undefined, '1', '2', '3', undefined]) await login(code, '10.0.0.7');
    expect((await login(now(), '10.0.0.7')).statusCode).toBe(429);
    expect((await login(now(), '10.0.0.8')).statusCode).toBe(200);
  });

  it('takes a recovery code once, also when the secret is lost', async () => {
    const { recovery } = await turnOn();
    expect(new Set(recovery).size).toBe(8);
    await signedIn(recovery[0]!.toLowerCase());
    expect((await login(recovery[0])).statusCode).toBe(401);
    // As a start without the old secrets key leaves it.
    const stored = getSetting<object>(t.db, SECOND_STEP_KEY)!;
    setSetting(t.db, SECOND_STEP_KEY, { ...stored, secret: '' });
    expect((await login(codeAt('', stepOf(Date.now())))).statusCode).toBe(401);
    await signedIn(recovery[1]);
  });

  it('is turned off with the password and a code', async () => {
    const { now } = await turnOn();
    later();
    expect((await post('/off', { password: PASSWORD, code: '000' })).statusCode).toBe(403);
    expect((await post('/off', { password: PASSWORD, code: now() })).json().on).toBe(false);
    expect((await login()).statusCode).toBe(200);
  });
});
