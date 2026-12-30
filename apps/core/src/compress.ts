/** The larger JSON answers go out compressed: lists of runs and tasks shrink to about a tenth. */
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import type { FastifyInstance } from 'fastify';

const gzipped = promisify(gzip);
/** Below this it saves no packet. */
const MIN_LENGTH = 2_048;

export function compressAnswers(app: FastifyInstance): void {
  app.addHook('onSend', async (request, reply, payload) => {
    if (typeof payload !== 'string' || payload.length < MIN_LENGTH) return payload;
    // The answers about the sign-in hold its key.
    if (request.url.startsWith('/api/auth/') || reply.hasHeader('content-encoding')) return payload;
    if (!String(reply.getHeader('content-type')).startsWith('application/json')) return payload;
    reply.header('vary', 'accept-encoding');
    if (!/\bgzip\b(?!\s*;\s*q=0(?:\.0*)?(?:,|$))/i.test(String(request.headers['accept-encoding'] ?? '')))
      return payload;
    const body = await gzipped(payload);
    reply.header('content-encoding', 'gzip');
    reply.header('content-length', body.length);
    return body;
  });
}
