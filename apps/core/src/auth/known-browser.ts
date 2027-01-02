import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const sign = (id: string, passwordHash: string) =>
  createHmac('sha256', passwordHash).update(`known browser ${id}`).digest('base64url');

/**
 * What a browser keeps once the right password was typed in it. It signs nobody in: it only gives that
 * browser tries of its own, so that the wrong passwords of others, who may look like the same computer
 * behind a proxy, do not close the sign-in for it. A new password makes it worthless.
 */
export function newKnownBrowser(passwordHash: string): string {
  const id = randomBytes(16).toString('base64url');
  return `${id}.${sign(id, passwordHash)}`;
}

/** The id in `cookie`, or null when it is not one that was given out. */
export function knownBrowser(cookie: string | undefined, passwordHash: string | undefined): string | null {
  const [id, signature, ...more] = cookie?.split('.') ?? [];
  if (!id || !signature || more.length > 0 || !passwordHash) return null;
  const given = Buffer.from(signature);
  const right = Buffer.from(sign(id, passwordHash));
  return given.length === right.length && timingSafeEqual(given, right) ? id : null;
}
