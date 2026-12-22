/**
 * Web Push on Node's own crypto: the VAPID header that names this server to a browser's push service
 * (RFC 8292) and the encryption that keeps the text from that service (RFC 8188, RFC 8291).
 */
import {
  createCipheriv,
  createECDH,
  createPrivateKey,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  sign,
} from 'node:crypto';

export interface VapidKeys {
  /** Uncompressed P-256 point, base64url: what the browser is given to subscribe with. */
  publicKey: string;
  /** The private scalar, base64url. */
  privateKey: string;
}

export interface PushTarget {
  endpoint: string;
  p256dh: string;
  auth: string;
}

const b64u = (data: Buffer | Uint8Array | string) => Buffer.from(data).toString('base64url');
const raw = (text: string) => Buffer.from(text, 'base64url');

export function createVapidKeys(): VapidKeys {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const { x, y, d } = privateKey.export({ format: 'jwk' });
  return { publicKey: b64u(Buffer.concat([Buffer.from([4]), raw(x!), raw(y!)])), privateKey: d! };
}

/** The `Authorization` value for one push service; it is valid for 12 hours (24 is the most allowed). */
export function vapidAuthorization(endpoint: string, keys: VapidKeys, subject: string, now: number): string {
  const point = raw(keys.publicKey);
  const key = createPrivateKey({
    format: 'jwk',
    key: {
      kty: 'EC',
      crv: 'P-256',
      x: b64u(point.subarray(1, 33)),
      y: b64u(point.subarray(33)),
      d: keys.privateKey,
    },
  });
  const claims = {
    aud: new URL(endpoint).origin,
    exp: Math.floor(now / 1000) + 12 * 60 * 60,
    sub: subject,
  };
  const unsigned = `${b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }))}.${b64u(JSON.stringify(claims))}`;
  const signature = sign('sha256', Buffer.from(unsigned), { key, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${unsigned}.${b64u(signature)}, k=${keys.publicKey}`;
}

const hkdf = (salt: Buffer, ikm: Buffer, info: Buffer, length: number) =>
  Buffer.from(hkdfSync('sha256', ikm, salt, info, length));

/** Encrypts `text` so that only the subscribed browser reads it, as one `aes128gcm` record. */
export function encryptPush(
  text: string,
  target: Pick<PushTarget, 'p256dh' | 'auth'>,
  /** Fixed only by the test that follows the RFC's example. */
  fixed?: { privateKey: Buffer; salt: Buffer },
): Buffer {
  const own = createECDH('prime256v1');
  if (fixed) own.setPrivateKey(fixed.privateKey);
  else own.generateKeys();
  const ownPublic = own.getPublicKey();
  const browserPublic = raw(target.p256dh);
  const salt = fixed?.salt ?? randomBytes(16);

  const ikm = hkdf(
    raw(target.auth),
    own.computeSecret(browserPublic),
    Buffer.concat([Buffer.from('WebPush: info\0'), browserPublic, ownPublic]),
    32,
  );
  const key = hkdf(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
  const nonce = hkdf(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12);

  const cipher = createCipheriv('aes-128-gcm', key, nonce);
  // 2 marks the last (here: only) record.
  const body = Buffer.concat([
    cipher.update(Buffer.from(text)),
    cipher.update(Buffer.from([2])),
    cipher.final(),
  ]);

  const recordSize = Buffer.alloc(4);
  recordSize.writeUInt32BE(4096);
  return Buffer.concat([
    salt,
    recordSize,
    Buffer.from([ownPublic.length]),
    ownPublic,
    body,
    cipher.getAuthTag(),
  ]);
}
