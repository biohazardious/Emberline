import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, ApiRequestError, UnreachableError, withTimeout } from './api';

const respond = (status: number, statusText: string, body: string) =>
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(body, { status, statusText })));

afterEach(() => vi.unstubAllGlobals());

describe('api errors', () => {
  it('a non-JSON error body (a proxy page) still becomes an ApiRequestError', async () => {
    respond(413, 'Payload Too Large', '<html><body>413 Request Entity Too Large</body></html>');
    await expect(api('/api/projects', 'POST', {})).rejects.toEqual(
      new ApiRequestError(413, 'http_error', 'Payload Too Large'),
    );
  });
  it('says in words that Emberline cannot be reached: no connection, or a proxy without it', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    await expect(api('/api/projects')).rejects.toThrow('Emberline cannot be reached.');
    for (const status of [502, 503, 504]) {
      respond(status, '', '<html><body>Bad gateway</body></html>');
      await expect(api('/api/projects')).rejects.toBeInstanceOf(UnreachableError);
    }
    // Emberline itself says 503 too, for something that is not ready.
    respond(503, '', JSON.stringify({ error: 'runner_down', message: 'The runner is away' }));
    await expect(api('/api/projects')).rejects.toMatchObject({ code: 'runner_down' });
  });
  it('is never empty where the connection sends no words with a status', async () => {
    respond(500, '', '<html></html>');
    await expect(api('/api/projects')).rejects.toThrow('The server answered with error 500.');
  });
  it('a JSON error body keeps its code and message', async () => {
    respond(409, 'Conflict', JSON.stringify({ error: 'name_taken', message: 'Taken' }));
    await expect(api('/api/projects', 'POST', {})).rejects.toMatchObject({
      status: 409,
      code: 'name_taken',
      message: 'Taken',
    });
  });
});

describe('withTimeout', () => {
  afterEach(() => vi.useRealTimers());

  it('rejects once the time is up without an answer, so a caller can fall back', async () => {
    vi.useFakeTimers();
    const never = new Promise<string>(() => undefined);
    const raced = withTimeout(never, 5_000);
    const settled = vi.fn();
    raced.then(settled, settled);
    await vi.advanceTimersByTimeAsync(4_999);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await expect(raced).rejects.toThrow('no answer within 5000 ms');
  });

  it('passes an answer or an error that comes in time through', async () => {
    await expect(withTimeout(Promise.resolve('p1'), 5_000)).resolves.toBe('p1');
    const failed = new ApiRequestError(500, 'boom', 'boom');
    await expect(withTimeout(Promise.reject(failed), 5_000)).rejects.toBe(failed);
  });
});
