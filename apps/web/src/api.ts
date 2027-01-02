import { CSRF_HEADER } from '@emberline/protocol';
import { getSessionKey } from './sessionKey';
import { t, tServer } from './i18n';
import { pressWaitsFor } from './pressed';

export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** The rest of the error body (core spreads `details` into it), e.g. `blocking` or `canStartNew`. */
    readonly data: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

/** No answer from Emberline itself: no connection, or it is stopped or restarting behind a proxy. */
export class UnreachableError extends Error {
  constructor() {
    super(t('Emberline cannot be reached. Check your connection, then try again.'));
    this.name = 'UnreachableError';
  }
}

/** What a proxy answers for an Emberline that does not. */
const PROXY_DOWN = new Set([502, 503, 504]);

/** Asked for every few seconds: how a page learns that Emberline does not answer. */
const STATUS_PATH = '/api/system';
const STATUS_TIMEOUT_MS = 8_000;

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/**
 * JSON fetch against core. Mutating requests carry the CSRF header core requires: the per-login key
 * once signed in, `1` before (setup, login). Reads send the key too, so `/api/auth/state` can tell a
 * key from another sign-in.
 */
export function api<T>(path: string, method: Method = 'GET', body?: unknown): Promise<T> {
  const answer = request<T>(path, method, body);
  return method === 'GET' ? answer : pressWaitsFor(answer);
}

async function request<T>(path: string, method: Method, body: unknown): Promise<T> {
  const headers: Record<string, string> = {};
  const key = getSessionKey();
  if (method !== 'GET') headers[CSRF_HEADER] = key ?? '1';
  else if (key) headers[CSRF_HEADER] = key;
  // A file goes as it is, whatever its size.
  const file = body instanceof Blob;
  if (body !== undefined) headers['content-type'] = file ? 'application/octet-stream' : 'application/json';

  const res = await fetch(path, {
    // A connection that is lost without a word would leave the page waiting for minutes.
    ...(path === STATUS_PATH && { signal: AbortSignal.timeout(STATUS_TIMEOUT_MS) }),
    method,
    headers,
    body: body === undefined ? undefined : file ? body : JSON.stringify(body),
    credentials: 'same-origin',
  }).catch(() => {
    throw new UnreachableError();
  });
  const text = await res.text().catch(() => {
    throw new UnreachableError();
  });
  let json: unknown;
  try {
    json = text ? (JSON.parse(text) as unknown) : undefined;
  } catch {
    // Not JSON: a reverse proxy's error page. A failure still needs its status.
    if (res.ok) throw new Error(t('The server sent a reply Emberline could not read.'));
    if (res.status === 401) window.dispatchEvent(new Event('emberline:unauthorized'));
    if (PROXY_DOWN.has(res.status)) throw new UnreachableError();
    throw new ApiRequestError(res.status, 'http_error', statusText(res));
  }
  if (!res.ok) {
    const err = (json && typeof json === 'object' ? json : {}) as Record<string, unknown> & {
      error?: string;
      message?: string;
    };
    if (res.status === 401) window.dispatchEvent(new Event('emberline:unauthorized'));
    throw new ApiRequestError(
      res.status,
      err.error ?? 'http_error',
      err.message ? tServer(err.message) : statusText(res),
      err,
    );
  }
  return json as T;
}

/** HTTP/2 sends no words with a status. */
const statusText = (res: Response): string =>
  res.statusText || t('The server answered with error {status}.', { status: res.status });

export const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** `promise`, or a rejection once `ms` passed without an answer (the request itself is not cancelled). */
export function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(t('no answer within {ms} ms', { ms }))), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}
