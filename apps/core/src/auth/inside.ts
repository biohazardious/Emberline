/**
 * Core's own requests to its API, for the steps of the assistant's card that a signed-in person pressed
 * Start on: they go through the same routes, with the same checks, as a press on the page itself.
 */
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { CSRF_HEADER } from '@emberline/protocol';
import type { FastifyInstance } from 'fastify';
import { HttpError } from '../errors.js';

const INSIDE_HEADER = 'x-emberline-inside';
/** Known to this process only: never stored, logged or sent anywhere. */
const KEY = randomBytes(32).toString('hex');

const insideHeaders = (): Record<string, string> => ({ [INSIDE_HEADER]: KEY });

export function isInside(headers: Record<string, unknown>): boolean {
  const given = headers[INSIDE_HEADER];
  return (
    typeof given === 'string' &&
    given.length === KEY.length &&
    timingSafeEqual(Buffer.from(given), Buffer.from(KEY))
  );
}

/** Sends such a request without the network. Throws what the route answers when it refuses. */
export const callInside =
  (app: FastifyInstance) =>
  async <T>(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, body?: object): Promise<T> => {
    const res = await app.inject({
      method,
      url,
      headers: { ...insideHeaders(), [CSRF_HEADER]: '1' },
      ...(method === 'GET' || method === 'DELETE' ? {} : { payload: body ?? {} }),
    });
    const answer = (res.body ? res.json() : null) as T & { error?: string; message?: string };
    if (res.statusCode >= 400)
      throw new HttpError(
        res.statusCode,
        answer?.error ?? 'failed',
        answer?.message ?? `Emberline answered ${res.statusCode}`,
      );
    return answer;
  };
