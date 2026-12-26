/**
 * What a running preview answers. Whether the Live Browser may frame it: curl (in the runner, via
 * `execCommand`) reads the response headers and `X-Frame-Options` / CSP `frame-ancestors` decide.
 * Only what the headers state is judged; anything else is `unknown`. And which address to open: an
 * API often has nothing at its root, so one of its endpoints that answers is looked for.
 */
import type { AppEndpoint, PreviewFraming, PreviewPages } from '@emberline/protocol';
import { execCommand, RUNNER_BIN, runnerSystemCommand } from '../command-exec.js';
import { openApiEndpoints, readEndpoints } from './app-endpoints.js';

const UNKNOWN: PreviewFraming = { state: 'unknown', reason: null };
const ALLOWED: PreviewFraming = { state: 'allowed', reason: null };
const NEUTRAL_CWD = '/';
const PROBE_TIMEOUT_MS = 10_000;

/** From `curl -D -` output: the last header block decides (a `100 Continue` block before it is ignored). */
export function framingFromHeaders(raw: string): PreviewFraming {
  const blocks = raw.split(/\r?\n\r?\n/).filter((block) => /^HTTP\/\S+ \d{3}/.test(block.trimStart()));
  const last = blocks.at(-1);
  if (!last) return UNKNOWN;
  const [statusLine = '', ...lines] = last.trimStart().split(/\r?\n/);
  if (/^HTTP\/\S+ 3\d\d/.test(statusLine)) return UNKNOWN;

  const headers = new Map<string, string[]>();
  for (const line of lines) {
    const colon = line.indexOf(':');
    if (colon <= 0) continue;
    const name = line.slice(0, colon).trim().toLowerCase();
    headers.set(name, [...(headers.get(name) ?? []), line.slice(colon + 1).trim()]);
  }

  const ancestors: string[][] = [];
  for (const value of headers.get('content-security-policy') ?? []) {
    for (const directive of value.split(';')) {
      const [name, ...sources] = directive.trim().split(/\s+/);
      if (name?.toLowerCase() === 'frame-ancestors') ancestors.push(sources);
    }
  }
  if (ancestors.length > 0) {
    const refusing = ancestors.find((sources) => {
      const lower = sources.map((s) => s.toLowerCase());
      return lower.length > 0 && (lower.every((s) => s === "'none'") || lower.every((s) => s === "'self'"));
    });
    if (refusing)
      return { state: 'refused', reason: `Content-Security-Policy: frame-ancestors ${refusing.join(' ')}` };
    return ancestors.every((sources) => sources.includes('*')) ? ALLOWED : UNKNOWN;
  }

  const xfo = headers.get('x-frame-options')?.[0];
  if (xfo === undefined) return ALLOWED;
  const value = xfo.toUpperCase();
  return value === 'DENY' || value === 'SAMEORIGIN'
    ? { state: 'refused', reason: `X-Frame-Options: ${value}` }
    : UNKNOWN;
}

/** The probe's outcome: `status` is null when the app sent no HTTP response at all. */
interface Probe {
  framing: PreviewFraming;
  status: number | null;
}

/** The system curl, no runner environment, and `-q` (first) so no ~/.curlrc applies. In the runner: a command preview listens on its localhost. */
const curl = (args: string[], maxOutputBytes?: number) =>
  execCommand({
    ...runnerSystemCommand({
      file: RUNNER_BIN.curl,
      args: ['-q', '-s', '--noproxy', '*', ...args],
      cwd: NEUTRAL_CWD,
      timeoutMs: PROBE_TIMEOUT_MS,
    }),
    ...(maxOutputBytes ? { maxOutputBytes } : {}),
  });

async function probe(url: string, seconds = 5): Promise<Probe> {
  try {
    const { stdout } = await curl(['-o', '/dev/null', '-D', '-', '--max-time', String(seconds), url]);
    const status = [...stdout.matchAll(/(?:^|\n)HTTP\/\S+ (\d{3})/g)].at(-1)?.[1];
    return { framing: framingFromHeaders(stdout), status: status ? Number(status) : null };
  } catch {
    return { framing: UNKNOWN, status: null };
  }
}

/** Where web frameworks put the description of an API, and a page that shows it. */
const OPENAPI = ['/openapi/v1.json', '/swagger/v1/swagger.json', '/openapi.json', '/v3/api-docs'];
const DOC_PAGES = ['/swagger/index.html', '/docs', '/scalar'];
const DOCUMENT_MAX = 1024 * 1024;

/** A GET should change nothing, but the name of these says otherwise: only a person opens them. */
const ACTS =
  /(?:^|[/_.-])(?:log-?out|sign-?out|delete|remove|reset|clear|purge|drop|shut-?down|stop|kill|exit|quit|restart|start|run|send|pay|cancel|unsubscribe|seed|migrate|trigger|sync|import)(?=$|[/_.-])/i;
/** They answer, but say little about the app. */
const DULL = /health|ping|ready|live|metrics|version|favicon/i;
const MAX_TRIES = 8;
/** What is looked for after the root keeps the person waiting: this long at most. */
const SEARCH_MS = 8_000;

const nothingThere = (status: number | null): boolean => status === 404 || status === 405;
const opens = (status: number | null): boolean => status !== null && status >= 200 && status < 400;

async function served(url: string): Promise<AppEndpoint[]> {
  const documents = await Promise.all(
    OPENAPI.map((page) =>
      curl(['-f', '--max-time', '3', url + page.slice(1)], DOCUMENT_MAX).then(
        ({ stdout }) => openApiEndpoints(stdout) ?? [],
        () => [],
      ),
    ),
  );
  return documents.find((endpoints) => endpoints.length > 0) ?? [];
}

/** Which app runs at an address: where its source is, and the address in it that a person chose. */
export interface AppPages {
  dir: string;
  chosen?: string | undefined;
}

export interface PreviewLook {
  framing: PreviewFraming;
  pages?: PreviewPages;
}

async function look(url: string, app?: AppPages): Promise<PreviewLook & { answered: boolean }> {
  const root = await probe(url);
  const answered = root.status !== null;
  if (!app || !answered) return { framing: root.framing, answered };
  const inSource = readEndpoints(app.dir);
  const missing = nothingThere(root.status);
  if (!missing && inSource.length === 0) return { framing: root.framing, answered };
  const described = await served(url);
  const endpoints = described.length > 0 ? described : inSource;
  const at = async (page: string) => ({ page, ...(await probe(url + page.slice(1), 2)) });

  if (app.chosen && app.chosen !== '/') {
    const chosen = await at(app.chosen);
    if (chosen.status !== null && !nothingThere(chosen.status))
      return { framing: chosen.framing, answered, pages: { path: app.chosen, endpoints } };
  }
  if (!missing) return { framing: root.framing, answered, pages: { path: '/', endpoints } };

  const tries = endpoints
    .filter((e) => e.method === 'GET' && e.path !== '/' && !e.path.includes('{') && !ACTS.test(e.path))
    .map((e) => e.path)
    .sort((a, b) => Number(DULL.test(a)) - Number(DULL.test(b)))
    .slice(0, MAX_TRIES);
  const end = Date.now() + SEARCH_MS;
  for (const page of [...tries, ...DOC_PAGES]) {
    if (Date.now() > end) break;
    const { status, framing } = await at(page);
    if (opens(status)) return { framing, answered, pages: { path: page, endpoints } };
  }
  return { framing: root.framing, answered, pages: { path: null, endpoints } };
}

/** Asks the preview root (as the runner reaches it) for its headers; any failure is `unknown`. */
export async function probePreviewFraming(url: string): Promise<PreviewFraming> {
  return (await probe(url)).framing;
}

/** How long a probe that got no HTTP response (the dev server is not listening yet) is kept. */
const NO_ANSWER_RETRY_MS = 3_000;

interface Entry {
  startKey: string;
  promise: Promise<PreviewLook>;
  /** Set when the probe settled without an HTTP response: the time after which `get` probes again. */
  retryAt?: number;
}

export class PreviewFramingCache {
  private readonly entries = new Map<string, Entry>();

  constructor(
    private readonly now: () => number = Date.now,
    private readonly retryMs: number = NO_ANSWER_RETRY_MS,
  ) {}

  /** The framing alone, see {@link look}. */
  async get(target: string, startKey: string, url: string): Promise<PreviewFraming> {
    return (await this.look(target, startKey, url)).framing;
  }

  /**
   * One look per (target, start, chosen address): `startKey` changes with each start; concurrent
   * callers share it. One that got an answer stays for the start; one that got none is kept only for
   * a few seconds, so a dev server that was not listening yet is asked again by a later poll.
   */
  look(target: string, start: string, url: string, app?: AppPages): Promise<PreviewLook> {
    const startKey = `${start} ${app?.chosen ?? ''}`;
    const known = this.entries.get(target);
    if (known && known.startKey === startKey && (known.retryAt === undefined || this.now() < known.retryAt))
      return known.promise;
    const entry: Entry = { startKey, promise: Promise.resolve({ framing: UNKNOWN }) };
    entry.promise = look(url, app).then(({ answered, ...seen }) => {
      if (!answered) entry.retryAt = this.now() + this.retryMs;
      return seen;
    });
    this.entries.set(target, entry);
    return entry.promise;
  }

  forget(target: string): void {
    this.entries.delete(target);
  }
}
