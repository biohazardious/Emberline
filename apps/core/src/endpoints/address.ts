import { BlockList, isIP } from 'node:net';
import { badRequest } from '../errors.js';

/** The services of Emberline's own Compose stack; an endpoint is never one of them. */
export const OWN_SERVICES = ['core', 'runner', 'ops', 'docker'] as const;

/** Names clouds answer their machine credentials on, besides the link-local addresses. */
const METADATA_HOSTS = new Set([
  'metadata',
  'metadata.google.internal',
  'instance-data',
  'instance-data.ec2.internal',
]);

/**
 * Networks no model server is on and no request may reach: link-local (where every cloud serves its
 * instance credentials), the metadata addresses outside it, and addresses that are no single host.
 * The connection test checks them again on the address a name resolves to (probe-script.ts).
 */
export const BLOCKED_NETWORKS: readonly (readonly [string, number, 'ipv4' | 'ipv6'])[] = [
  ['0.0.0.0', 8, 'ipv4'],
  ['169.254.0.0', 16, 'ipv4'],
  ['100.100.100.200', 32, 'ipv4'],
  ['168.63.129.16', 32, 'ipv4'],
  ['192.0.0.0', 24, 'ipv4'],
  ['224.0.0.0', 4, 'ipv4'],
  ['240.0.0.0', 4, 'ipv4'],
  ['::', 128, 'ipv6'],
  ['fe80::', 10, 'ipv6'],
  ['fd00:ec2::', 32, 'ipv6'],
  ['fd20:ce::', 32, 'ipv6'],
  ['ff00::', 8, 'ipv6'],
];

const blocked = new BlockList();
for (const [address, bits, family] of BLOCKED_NETWORKS) blocked.addSubnet(address, bits, family);

const refused = (why: string) => badRequest(why);

/**
 * The address of an endpoint as Emberline stores it: `http(s)://host[:port][/path]`, without the `/v1`
 * the APIs add. Refuses what is not a plain web address and Emberline's own services by name; what
 * a name resolves to is checked as the runner connects.
 */
export function endpointAddress(raw: string, hookUrl: string): string {
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `http://${raw}`);
  } catch {
    throw refused('Write the address like http://192.168.1.20:11434.');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:')
    throw refused('The address must start with http:// or https://.');
  if (url.username || url.password)
    throw refused('Leave the user name and password out of the address; a key has its own field.');
  if (url.search || url.hash) throw refused('Leave out everything from the ? or # in the address.');
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  const own = new URL(hookUrl);
  if ((OWN_SERVICES as readonly string[]).includes(host) || url.host === own.host)
    throw refused("That is one of Emberline's own services, not a model server.");
  const ip = host.replace(/^\[|\]$/g, '');
  if (METADATA_HOSTS.has(host) || (isIP(ip) && blocked.check(ip, isIP(ip) === 6 ? 'ipv6' : 'ipv4')))
    throw refused('That address belongs to a cloud provider or to no single machine, not to a model server.');
  const path = url.pathname.replace(/\/+$/, '').replace(/\/v1$/, '');
  return `${url.protocol}//${url.host}${path}`;
}

/** `localhost` as the runner sees it: the runner's own container. */
export function isLoopback(baseUrl: string): boolean {
  const host = new URL(baseUrl).hostname.replace(/^\[|\]$/g, '');
  return host === 'localhost' || host.endsWith('.localhost') || host === '::1' || /^127\./.test(host);
}
