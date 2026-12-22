import {
  createDecipheriv,
  createECDH,
  createPublicKey,
  type ECDH,
  hkdfSync,
  randomBytes,
  verify,
} from 'node:crypto';
import type { PushDevicesResponse, Run } from '@emberline/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { settings as settingsTable } from './db/schema.js';
import type { PushMessage } from './notifications/push-devices.js';
import { NotificationService } from './notifications/service.js';
import { encryptPush } from './notifications/web-push.js';
import { authHeaders, createTestApp, setupAndLogin, type TestApp } from './test-utils.js';

/** A browser's side of a subscription: it has the private key, so it can read what was sent. */
class FakeBrowser {
  readonly ecdh: ECDH = createECDH('prime256v1');
  readonly auth = randomBytes(16);
  readonly subscription: { endpoint: string; p256dh: string; auth: string; name: string };

  constructor(id: string) {
    this.ecdh.generateKeys();
    this.subscription = {
      endpoint: `https://push.example.test/send/${id}`,
      p256dh: this.ecdh.getPublicKey('base64url'),
      auth: this.auth.toString('base64url'),
      name: `Browser ${id}`,
    };
  }

  read(body: Buffer): PushMessage {
    return JSON.parse(this.readText(body)) as PushMessage;
  }

  readText(body: Buffer): string {
    const salt = body.subarray(0, 16);
    const sender = body.subarray(21, 21 + body[20]!);
    const sealed = body.subarray(21 + body[20]!);
    const hkdf = (s: Buffer, ikm: Buffer, info: Buffer, n: number) =>
      Buffer.from(hkdfSync('sha256', ikm, s, info, n));
    const info = Buffer.concat([Buffer.from('WebPush: info\0'), this.ecdh.getPublicKey(), sender]);
    const ikm = hkdf(this.auth, this.ecdh.computeSecret(sender), info, 32);
    const key = hkdf(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
    const nonce = hkdf(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12);
    const open = createDecipheriv('aes-128-gcm', key, nonce);
    open.setAuthTag(sealed.subarray(-16));
    const text = Buffer.concat([open.update(sealed.subarray(0, -16)), open.final()]);
    return text.subarray(0, text.lastIndexOf(2)).toString();
  }
}

/** A push service that keeps what it was sent and answers with `status`. */
function fakePushService() {
  const got: { url: string; headers: Record<string, string>; body: Buffer }[] = [];
  const service = {
    got,
    status: 201,
    fetch: (async (url: string, init: RequestInit) => {
      got.push({
        url: String(url),
        headers: init.headers as Record<string, string>,
        body: Buffer.from(init.body as Uint8Array),
      });
      return new Response(null, { status: service.status });
    }) as unknown as typeof fetch,
  };
  return service;
}

const until = async (done: () => boolean) => {
  for (let i = 0; i < 100 && !done(); i++) await new Promise((r) => setTimeout(r, 10));
};

describe('encryptPush', () => {
  it('gives the exact bytes of the example in RFC 8291, section 5', () => {
    const body = encryptPush(
      'When I grow up, I want to be a watermelon',
      {
        p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
        auth: 'BTBZMqHH6r4Tts7J_aSIgg',
      },
      {
        privateKey: Buffer.from('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw', 'base64url'),
        salt: Buffer.from('DGv6ra1nlYgDCS1FRnbzlw', 'base64url'),
      },
    );
    expect(body.toString('base64url')).toBe(
      'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
    );
  });
});

describe('notifications to browsers', () => {
  let t: TestApp | undefined;
  afterEach(async () => {
    await t?.close();
    t = undefined;
  });

  /** A run that asks a question, as the service hears about it. */
  const asking = (id: string) =>
    ({
      id,
      projectId: 'p1',
      title: 'Add a sitemap',
      branch: null,
      lastEvent: 'Notification',
      stateChangedAt: new Date(Date.now() + 1000).toISOString(),
      status: { kind: 'needs_you', reason: 'question', seen: false },
      attention: {
        reason: 'question',
        detail: 'Which domain?',
        since: new Date(Date.now() + 1000).toISOString(),
        occurrence: `${id}:q1`,
      },
    }) as unknown as Run;

  /** The service on a real database, fed by a run source the test speaks for. */
  function serviceWith(app: TestApp, push: ReturnType<typeof fakePushService>) {
    let hear: (run: Run) => void = () => undefined;
    const runs = {
      on: (event: string, listener: (run: Run) => void) => {
        if (event === 'run') hear = listener;
      },
      attentionOf: (run: Run) => run,
      getRun: (id: string) => asking(id),
    };
    const service = new NotificationService(app.db, runs as never, undefined, {
      pushFetch: push.fetch,
      retryDelayMs: 5,
    });
    return { service, say: (run: Run) => hear(run) };
  }

  it('sends an agent’s question to the browser, readable only there, with the run it opens', async () => {
    t = await createTestApp();
    const push = fakePushService();
    const { service, say } = serviceWith(t, push);
    const browser = new FakeBrowser('a');
    service.push.add(browser.subscription);

    say(asking('run-1'));
    await until(() => push.got.length > 0);

    expect(push.got).toHaveLength(1);
    const { url, headers, body } = push.got[0]!;
    expect(url).toBe(browser.subscription.endpoint);
    expect(body.toString('latin1')).not.toContain('sitemap');
    expect(browser.read(body)).toMatchObject({
      title: 'Needs you: Add a sitemap',
      path: '/runs/run-1',
      urgent: true,
    });
    expect(headers.TTL).toBe('86400');
    expect(headers.Topic).toMatch(/^[A-Za-z0-9_-]{32}$/);

    // The push service checks who sends: a token for its own origin, signed with the key it was given.
    const [, token, key] = /^vapid t=(.+), k=(.+)$/.exec(headers.Authorization!)!;
    expect(key).toBe(service.push.publicKey());
    const [head, claims, signature] = token!.split('.');
    expect(JSON.parse(Buffer.from(claims!, 'base64url').toString())).toMatchObject({
      aud: 'https://push.example.test',
    });
    const point = Buffer.from(key!, 'base64url');
    const publicKey = createPublicKey({
      format: 'jwk',
      key: {
        kty: 'EC',
        crv: 'P-256',
        x: point.subarray(1, 33).toString('base64url'),
        y: point.subarray(33).toString('base64url'),
      },
    });
    expect(
      verify(
        'sha256',
        Buffer.from(`${head}.${claims}`),
        { key: publicKey, dsaEncoding: 'ieee-p1363' },
        Buffer.from(signature!, 'base64url'),
      ),
    ).toBe(true);

    say(asking('run-1'));
    await new Promise((r) => setTimeout(r, 30));
    expect(push.got).toHaveLength(1);
  });

  it('forgets a browser that dropped its subscription and tries another failure once more', async () => {
    t = await createTestApp();
    const push = fakePushService();
    const { service, say } = serviceWith(t, push);
    service.push.add(new FakeBrowser('a').subscription);

    push.status = 503;
    say(asking('run-1'));
    await until(() => push.got.length >= 2);
    expect(push.got).toHaveLength(2);
    expect(service.push.list()).toHaveLength(1);

    push.status = 410;
    say(asking('run-2'));
    await until(() => service.push.list().length === 0);
    expect(service.push.list()).toEqual([]);
  });

  it('keeps addresses and secrets sealed and off the API, and needs a sign-in', async () => {
    t = await createTestApp();
    expect((await t.app.inject({ url: '/api/notifications/devices' })).statusCode).toBe(401);
    const headers = authHeaders(await setupAndLogin(t.app));
    const { subscription } = new FakeBrowser('a');
    const post = (payload: object) =>
      t!.app.inject({ method: 'POST', url: '/api/notifications/devices', headers, payload });

    const added = await post(subscription);
    expect(added.statusCode).toBe(200);
    const { devices, publicKey } = added.json() as PushDevicesResponse;
    expect(devices).toMatchObject([{ name: 'Browser a' }]);
    expect(added.body).not.toContain(subscription.endpoint);
    expect(added.body).not.toContain(subscription.auth);
    expect(Buffer.from(publicKey, 'base64url')).toHaveLength(65);

    const rows = t.db.$client.prepare('select endpoint, auth from push_devices').all();
    expect(JSON.stringify(rows)).not.toContain(subscription.auth);
    expect(JSON.stringify(rows)).not.toContain('push.example.test');
    const stored = JSON.stringify(t.db.select().from(settingsTable).all());
    expect(stored).toContain('notifications.vapid');
    expect(stored).toMatch(/"privateKey":"enc:v1:/);

    // The same browser again is the same device.
    expect(((await post(subscription)).json() as PushDevicesResponse).devices).toHaveLength(1);

    expect((await post({ ...subscription, endpoint: 'http://push.example.test/a' })).statusCode).toBe(400);
    expect((await post({ ...subscription, p256dh: 'AAAA' })).statusCode).toBe(400);
    expect((await post({ ...subscription, auth: 'AAAA' })).statusCode).toBe(400);

    const gone = await t.app.inject({
      method: 'DELETE',
      url: `/api/notifications/devices/${devices[0]!.id}`,
      headers,
    });
    expect((gone.json() as PushDevicesResponse).devices).toEqual([]);
  });
});
