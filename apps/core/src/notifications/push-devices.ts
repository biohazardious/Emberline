/** The browsers and phones that asked for notifications, and sending to them over Web Push. */
import { createECDH, createHash } from 'node:crypto';
import type { PushDevice, SubscribePushBody, TestNotificationResponse } from '@emberline/protocol';
import { asc, eq } from 'drizzle-orm';
import { type Db, getSetting, setSetting } from '../db/index.js';
import { pushDevices } from '../db/schema.js';
import { badRequest, notFound } from '../errors.js';
import { createVapidKeys, encryptPush, type VapidKeys, vapidAuthorization } from './web-push.js';

const VAPID_KEY = 'notifications.vapid';
/** Push services want a way to reach whoever runs the sender; the project's page says nothing about the user. */
const SUBJECT = 'https://github.com/biohazardious/emberline';
/** How long a push service keeps a message for a device that is offline. */
const TTL_SECONDS = 24 * 60 * 60;
const MAX_DEVICES = 20;

/** What the service worker gets; `path` is where a click leads. */
export interface PushMessage {
  title: string;
  body: string;
  path: string;
  /** Messages with the same tag replace each other. */
  tag: string;
  urgent: boolean;
}

const hash = (text: string) => createHash('sha256').update(text).digest('base64url');

/** The device's id, which the browser works out the same way from its own subscription. */
export const pushDeviceId = (endpoint: string) => hash(endpoint);

function checkKeys(p256dh: string, auth: string): void {
  try {
    const probe = createECDH('prime256v1');
    probe.generateKeys();
    probe.computeSecret(Buffer.from(p256dh, 'base64url'));
  } catch {
    throw badRequest('the subscription key is not valid');
  }
  if (Buffer.from(auth, 'base64url').length !== 16) throw badRequest('the subscription secret is not valid');
}

export class PushDevices {
  constructor(
    private readonly db: Db,
    private readonly options: { fetch?: typeof fetch; now?: () => number } = {},
  ) {}

  private keys(): VapidKeys {
    const stored = getSetting<VapidKeys>(this.db, VAPID_KEY);
    if (stored?.publicKey && stored.privateKey) return stored;
    const created = createVapidKeys();
    setSetting(this.db, VAPID_KEY, created);
    return created;
  }

  publicKey(): string {
    return this.keys().publicKey;
  }

  list(): PushDevice[] {
    return this.db
      .select()
      .from(pushDevices)
      .orderBy(asc(pushDevices.createdAt))
      .all()
      .map((d) => ({ id: d.id, name: d.name, createdAt: d.createdAt.toISOString() }));
  }

  any(): boolean {
    return this.db.select({ id: pushDevices.id }).from(pushDevices).limit(1).get() !== undefined;
  }

  add(body: SubscribePushBody): PushDevice {
    checkKeys(body.p256dh, body.auth);
    const id = pushDeviceId(body.endpoint);
    const known = this.list();
    if (known.length >= MAX_DEVICES && !known.some((d) => d.id === id)) {
      throw badRequest(`at most ${MAX_DEVICES} devices; remove one first`);
    }
    const values = { endpoint: body.endpoint, p256dh: body.p256dh, auth: body.auth, name: body.name };
    this.db
      .insert(pushDevices)
      .values({ id, ...values, createdAt: new Date() })
      .onConflictDoUpdate({ target: pushDevices.id, set: values })
      .run();
    return this.list().find((d) => d.id === id)!;
  }

  remove(id: string): void {
    this.db.delete(pushDevices).where(eq(pushDevices.id, id)).run();
  }

  /** Sends to every device; ok when one of them took it. */
  async sendAll(message: PushMessage): Promise<boolean> {
    const rows = this.db.select().from(pushDevices).all();
    const results = await Promise.all(rows.map((row) => this.send(row, message)));
    return results.some((r) => r.ok);
  }

  async sendTo(id: string, message: PushMessage): Promise<TestNotificationResponse> {
    const row = this.db.select().from(pushDevices).where(eq(pushDevices.id, id)).get();
    if (!row) throw notFound('device not found');
    return this.send(row, message);
  }

  private async send(
    row: typeof pushDevices.$inferSelect,
    message: PushMessage,
  ): Promise<TestNotificationResponse> {
    try {
      const res = await (this.options.fetch ?? fetch)(row.endpoint, {
        method: 'POST',
        headers: {
          Authorization: vapidAuthorization(
            row.endpoint,
            this.keys(),
            SUBJECT,
            (this.options.now ?? Date.now)(),
          ),
          'Content-Encoding': 'aes128gcm',
          'Content-Type': 'application/octet-stream',
          TTL: String(TTL_SECONDS),
          Urgency: message.urgent ? 'high' : 'normal',
          // While the device is offline, a newer message with the same topic takes the older one's place.
          Topic: hash(message.tag).slice(0, 32),
        },
        body: new Uint8Array(encryptPush(JSON.stringify(message), row)),
        // A push service answers itself; it never sends its caller elsewhere.
        redirect: 'error',
        signal: AbortSignal.timeout(8_000),
      });
      // The browser dropped this subscription: it never comes back.
      if (res.status === 404 || res.status === 410) this.remove(row.id);
      return { ok: res.ok, status: res.status, error: res.ok ? null : `HTTP ${res.status}` };
    } catch (error) {
      return { ok: false, status: null, error: error instanceof Error ? error.message : String(error) };
    }
  }
}
