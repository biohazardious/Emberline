import type { FastifyRequest } from 'fastify';
import { isIP } from 'node:net';
import { blockListOf } from './cidr.js';
import { normalizeIp } from './sessions.js';

/** Addresses no stranger on the internet has: this machine, home and office networks, and VPNs such as Tailscale. */
const HOME = blockListOf([
  '127.0.0.0/8',
  '10.0.0.0/8',
  '172.16.0.0/12',
  '192.168.0.0/16',
  '169.254.0.0/16',
  '100.64.0.0/10',
  '::1/128',
  'fc00::/7',
  'fe80::/10',
]);

function isHomeAddress(address: string | undefined): boolean {
  // A link-local address can name its interface (`fe80::1%eth0`).
  const ip = normalizeIp(address).replace(/%.*$/, '');
  const family = isIP(ip);
  return family !== 0 && HOME.check(ip, family === 6 ? 'ipv6' : 'ipv4');
}

/** Written by proxies that bring visitors from the internet, whatever else they say about them. */
const OUTSIDE_HEADERS = ['forwarded', 'cf-connecting-ip', 'true-client-ip', 'tailscale-funnel-request'];

/**
 * Stricter than {@link isFromHome}, for someone who shows no password: nothing in the request may hint
 * at a proxy that brings strangers.
 */
export function isSurelyFromHome(request: FastifyRequest): boolean {
  const { headers } = request;
  const real = headers['x-real-ip'];
  return (
    isFromHome(request) &&
    OUTSIDE_HEADERS.every((name) => headers[name] === undefined) &&
    (real === undefined || isHomeAddress(String(real)))
  );
}

/**
 * Whether a request comes from the home network. A proxy's own address says nothing of the visitor, so
 * every address it forwards must be a home one too, also without EMBERLINE_TRUST_PROXY: a visitor can add
 * such a header, but cannot take away what the proxy writes in it.
 */
export function isFromHome(request: FastifyRequest): boolean {
  const forwarded = [request.headers['x-forwarded-for'] ?? []]
    .flat()
    .flatMap((value) => value.split(','))
    .map((value) => value.trim())
    .filter(Boolean);
  return [request.raw.socket.remoteAddress, request.ip, ...forwarded].every(isHomeAddress);
}
