import { gunzipSync } from 'node:zlib';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { compressAnswers } from './compress.js';

let app: FastifyInstance;
const many = Array.from({ length: 200 }, (_, id) => ({ id, name: 'ışık' }));
beforeEach(() => {
  app = Fastify();
  compressAnswers(app);
  app.get('/api/many', async () => many);
  app.get('/api/few', async () => [1]);
  app.get('/api/auth/many', async () => many);
  app.get('/api/text', async (_request, reply) => reply.type('text/plain').send('x'.repeat(5_000)));
});
afterEach(() => app.close());
const get = (url: string, encoding?: string) =>
  app.inject({ url, headers: encoding ? { 'accept-encoding': encoding } : {} });

it('compresses a larger JSON answer for who can read it', async () => {
  const res = await get('/api/many', 'gzip, deflate, br');
  expect(res.headers).toMatchObject({ 'content-encoding': 'gzip', vary: 'accept-encoding' });
  expect(Number(res.headers['content-length'])).toBe(res.rawPayload.length);
  expect(JSON.parse(gunzipSync(res.rawPayload).toString())).toEqual(many);
  for (const encoding of [undefined, 'br', 'gzip;q=0'])
    expect((await get('/api/many', encoding)).json()).toEqual(many);
});

it('leaves the others as they are, and all about the sign-in', async () => {
  for (const url of ['/api/few', '/api/auth/many', '/api/text'])
    expect((await get(url, 'gzip')).headers['content-encoding']).toBeUndefined();
});
