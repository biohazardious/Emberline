import { isIPv6 } from 'node:net';
import { normalizeIp } from './sessions.js';

/**
 * What failed sign-ins are counted under: the address, for IPv6 its /64 network. One home or server gets
 * such a network whole, so counting single addresses would give it endless tries.
 */
export function throttleKey(address: string): string {
  const ip = normalizeIp(address).replace(/%.*$/, '');
  if (!isIPv6(ip)) return ip;
  const [head = '', tail] = ip.split('::');
  const groups = head ? head.split(':') : [];
  if (tail !== undefined) {
    const after = tail ? tail.split(':') : [];
    // An embedded IPv4 address takes the place of two groups.
    const size = after.length + (tail.includes('.') ? 1 : 0);
    groups.push(...Array<string>(Math.max(0, 8 - groups.length - size)).fill('0'), ...after);
  }
  return `${groups
    .slice(0, 4)
    .map((group) => parseInt(group, 16).toString(16))
    .join(':')}::/64`;
}
