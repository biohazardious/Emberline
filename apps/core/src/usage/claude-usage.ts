/**
 * The usage and limits panel's data (Claude's plan, its 5-hour and 7-day limits, Codex's limits, and
 * the token counts of the transcripts of Claude, Antigravity, Codex and models on the user's servers), read by core from each
 * agent's own folder (sign-ins.ts) or, without one, from the runner's home: volumes mounted read-only.
 *
 * Everything there is the agents' to write, so it is read as untrusted input: a file is opened only
 * through a descriptor that names exactly the expected path below the real home (no link anywhere
 * below it is followed, `.claude` itself included), it must be a regular file (a FIFO or a device
 * is never read), small files are read only up to {@link MAX_SMALL_FILE_BYTES}, transcripts only
 * their newest {@link MAX_TRANSCRIPT_BYTES} and only when they changed, within one scan's {@link MAX_SCAN_BYTES}, a line over
 * {@link MAX_LINE_BYTES} is skipped, every JSON parse is guarded, and only values of the expected
 * type and shape are kept. The credentials file's tokens are never part of the answer.
 */
import type { Dirent } from 'node:fs';
import { lstat, readdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import {
  type ClaudeTokenBucket,
  ClaudeUsageTelemetry,
  type ClaudeUsageWindow,
  type CodexLimits,
  LOCAL_MODELS_USAGE,
  type ProviderTokenTelemetry,
} from '@emberline/protocol';
import { type OpenedFile, openVerifiedFile } from '../outputs/safe-fs.js';
import { homeOf } from '../sign-ins.js';

/** What the Claude part of the panel shows: {@link ClaudeUsageTelemetry} without the other providers. */
export type ClaudeUsage = Omit<ClaudeUsageTelemetry, 'providerTokens'>;

/** Where core sees the runner's home (compose: `runner-home:/home/node:ro`). */
export const RUNNER_HOME = '/home/node';

export const MAX_SMALL_FILE_BYTES = 64 * 1024;
export const MAX_LINE_BYTES = 4 * 1024 * 1024;
export const MAX_TRANSCRIPT_BYTES = 64 * 1024 * 1024;
export const MAX_SCAN_BYTES = 512 * 1024 * 1024;
/** Transcripts looked at per scan at most (the newest). */
const MAX_FILES = 2_000;
const CHUNK = 1024 * 1024;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
/** A non-empty string of at most 200 characters, else null. */
const shortString = (v: unknown): string | null => (typeof v === 'string' && v && v.length <= 200 ? v : null);
/** A turn's token count: a whole number from 0 to a billion (no turn comes near), else 0. */
const count = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 && n <= 1e9 ? Math.floor(n) : 0;
};

function emptyBucket(): ClaudeTokenBucket {
  return {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheCreationTokens: 0,
    totalTokens: 0,
    turnCount: 0,
  };
}

export interface Tokens {
  input: number;
  output: number;
  cacheRead: number;
  cacheCreation: number;
}

function addTokens(bucket: ClaudeTokenBucket, t: Tokens): void {
  bucket.inputTokens += t.input;
  bucket.outputTokens += t.output;
  bucket.cacheReadTokens += t.cacheRead;
  bucket.cacheCreationTokens += t.cacheCreation;
  bucket.totalTokens += t.input + t.output + t.cacheRead + t.cacheCreation;
  bucket.turnCount += 1;
}

/** `rel` below the real home, opened as {@link openVerifiedFile} does; null when missing or refused. */
export async function openUnder(realHome: string, rel: string): Promise<OpenedFile | null> {
  const abs = path.join(realHome, rel);
  return openVerifiedFile(abs, abs).catch(() => null);
}

/** The parsed JSON of a small file below the home; undefined when missing, refused, too large or malformed. */
export async function readSmallJson(
  realHome: string,
  rel: string,
  maxBytes = MAX_SMALL_FILE_BYTES,
): Promise<unknown> {
  const opened = await openUnder(realHome, rel);
  if (!opened) return undefined;
  try {
    // Read up to one byte past the cap whatever fstat said: the file may grow meanwhile.
    const buffer = Buffer.alloc(maxBytes + 1);
    let length = 0;
    while (length < buffer.length) {
      const { bytesRead } = await opened.handle.read(buffer, length, buffer.length - length, length);
      if (bytesRead === 0) break;
      length += bytesRead;
    }
    if (length > maxBytes) return undefined;
    return JSON.parse(buffer.subarray(0, length).toString('utf8')) as unknown;
  } catch {
    return undefined;
  } finally {
    await opened.handle.close().catch(() => undefined);
  }
}

/**
 * Each line of the newest `maxBytes` of an open file (a tail's cut first line is dropped), skipping
 * lines over {@link MAX_LINE_BYTES}. Resolves with the bytes read.
 */
async function forEachLine(
  { handle, size }: OpenedFile,
  maxBytes: number,
  onLine: (line: string, index: number) => void,
): Promise<number> {
  const start = Math.max(0, size - maxBytes);
  const buffer = Buffer.alloc(CHUNK);
  let parts: Buffer[] = [];
  let partLength = 0;
  let overflow = false;
  let skip = start > 0;
  let index = 0;
  const emit = () => {
    if (!overflow && !skip) onLine(Buffer.concat(parts).toString('utf8'), index++);
    parts = [];
    partLength = 0;
    overflow = false;
    skip = false;
  };
  const keep = (piece: Buffer) => {
    if (overflow || piece.length === 0) return;
    if (partLength + piece.length > MAX_LINE_BYTES) {
      overflow = true;
      parts = [];
      partLength = 0;
      return;
    }
    parts.push(Buffer.from(piece));
    partLength += piece.length;
  };
  let position = start;
  while (position < size) {
    const { bytesRead } = await handle.read(buffer, 0, Math.min(CHUNK, size - position), position);
    if (bytesRead === 0) break;
    position += bytesRead;
    const chunk = buffer.subarray(0, bytesRead);
    let from = 0;
    for (let nl = chunk.indexOf(10, from); nl !== -1; nl = chunk.indexOf(10, from)) {
      keep(chunk.subarray(from, nl));
      emit();
      from = nl + 1;
    }
    keep(chunk.subarray(from));
  }
  if (partLength > 0 || overflow) emit();
  return position - start;
}

const listDir = (dir: string): Promise<Dirent[]> => readdir(dir, { withFileTypes: true }).catch(() => []);

export interface Candidate {
  rel: string;
  mtimeMs: number;
  size: number;
}

/** Regular files (by lstat: a link is none) changed since `cutoff`, newest first, at most {@link MAX_FILES}. */
export async function recentFiles(realHome: string, rels: string[], cutoff: number): Promise<Candidate[]> {
  const found: Candidate[] = [];
  for (const rel of rels) {
    const stats = await lstat(path.join(realHome, rel)).catch(() => null);
    if (stats?.isFile() && stats.mtimeMs >= cutoff)
      found.push({ rel, mtimeMs: stats.mtimeMs, size: stats.size });
  }
  return found.sort((a, b) => b.mtimeMs - a.mtimeMs).slice(0, MAX_FILES);
}

/** One answer of a model. */
export interface Turn {
  /** A later turn with the same key replaces this one (Claude logs a message once per block). */
  key: string;
  ts: number;
  tokens: Tokens;
  /** How long the model took, its wait for the first word included; null when the log cannot say. */
  ms: number | null;
  /** As the log names it; null when it does not. */
  model: string | null;
  /** The part of `cacheCreation` written for an hour, which costs more. */
  cacheHour?: number;
  /** Answered in the provider's faster, dearer mode. */
  fast?: boolean;
}

/** Reads one transcript, line by line; a new one per file, since it may remember what came before. */
export type LineReader = (line: string, file: Candidate, index: number) => Turn | null;

interface ScannedFile {
  mtimeMs: number;
  size: number;
  turns: Turn[];
}

/** What each transcript held at its last scan: a finished run's never changes, so it is read once. */
const scanned = new Map<string, ScannedFile>();

/** The turns in the newest `maxBytes` of one file, and how much was read; null when it is refused. */
export async function readTurns(
  realHome: string,
  file: Candidate,
  read: LineReader,
  maxBytes = MAX_TRANSCRIPT_BYTES,
): Promise<{ turns: Turn[]; bytes: number } | null> {
  const opened = await openUnder(realHome, file.rel);
  if (!opened) return null;
  const turns = new Map<string, Turn>();
  let bytes = 0;
  try {
    bytes = await forEachLine(opened, maxBytes, (line, i) => {
      const turn = read(line, file, i);
      if (turn) turns.set(turn.key, turn);
    });
  } catch {
    // A file that cannot be read to its end counts as far as it was read.
  } finally {
    await opened.handle.close().catch(() => undefined);
  }
  return { turns: [...turns.values()], bytes };
}

/** The turns of each candidate's lines within the scan's byte budget, newest file first. */
async function scanTurns(
  realHome: string,
  scope: string,
  files: Candidate[],
  newReader: () => LineReader,
): Promise<Turn[]> {
  let budget = MAX_SCAN_BYTES;
  const prefix = `${realHome}\0${scope}\0`;
  const seen = new Set<string>();
  const byKey = new Map<string, Turn>();
  for (const file of files) {
    const id = prefix + file.rel;
    seen.add(id);
    let entry = scanned.get(id);
    if (entry?.mtimeMs !== file.mtimeMs || entry.size !== file.size) {
      if (budget <= 0) continue;
      const read = await readTurns(realHome, file, newReader(), Math.min(MAX_TRANSCRIPT_BYTES, budget));
      if (!read) continue;
      budget -= read.bytes;
      entry = { mtimeMs: file.mtimeMs, size: file.size, turns: read.turns };
      scanned.set(id, entry);
    }
    for (const turn of entry.turns) byKey.set(turn.key, turn);
  }
  for (const id of scanned.keys()) if (id.startsWith(prefix) && !seen.has(id)) scanned.delete(id);
  return [...byKey.values()];
}

/** A step that took longer than this was interrupted or waited for something else: it has no speed. */
const MAX_STEP_MS = 10 * 60_000;

/** The local dates of the last 7 days, the oldest first, and the date of a moment. */
function localDays(now: number, timeZone: string | undefined) {
  const format = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  // Every time zone's days begin on a quarter of an hour, so one lookup serves all of it.
  const quarters = new Map<number, string>();
  const dateOf = (ts: number): string => {
    const quarter = Math.floor(ts / (HOUR / 4));
    let date = quarters.get(quarter);
    if (!date) quarters.set(quarter, (date = format.format(ts)));
    return date;
  };
  // Counted on the calendar: a day on which the clocks change is not 24 hours long.
  const today = Date.parse(`${dateOf(now)}T00:00:00Z`);
  const dates = Array.from({ length: 7 }, (_, i) =>
    new Date(today - (6 - i) * DAY).toISOString().slice(0, 10),
  );
  return { dates, dateOf };
}

/** Totals of the last hour, day and week, each of the last 7 days, and the speed of the last day. */
function telemetryOf(turns: readonly Turn[], now: number, timeZone?: string): ProviderTokenTelemetry {
  const hourly = emptyBucket();
  const daily = emptyBucket();
  const weekly = emptyBucket();
  const { dates, dateOf } = localDays(now, timeZone);
  const perDay = new Map(dates.map((date) => [date, 0]));
  let timedTokens = 0;
  let timedMs = 0;
  for (const { ts, tokens, ms } of turns) {
    if (ts < now - 7 * DAY) continue;
    addTokens(weekly, tokens);
    const date = dateOf(ts);
    const before = perDay.get(date);
    if (before !== undefined)
      perDay.set(date, before + tokens.input + tokens.output + tokens.cacheRead + tokens.cacheCreation);
    if (ts >= now - HOUR) addTokens(hourly, tokens);
    if (ts < now - DAY) continue;
    addTokens(daily, tokens);
    if (ms === null || ms <= 0 || ms > MAX_STEP_MS || tokens.output === 0) continue;
    timedTokens += tokens.output;
    timedMs += ms;
  }
  return {
    hourlyTokens: hourly,
    dailyTokens: daily,
    weeklyTokens: weekly,
    days: [...perDay].map(([date, totalTokens]) => ({ date, totalTokens })),
    tokensPerSecond: timedMs > 0 ? Math.round((timedTokens / timedMs) * 10_000) / 10 : null,
  };
}

export function parseRecord(line: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(line);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Claude's own transcript lines. The model's time for a message runs from the last line it answers
 * (a prompt or a tool's result) to the message's last block.
 */
export function claudeReader(): LineReader {
  let askedAt: number | null = null;
  let current: { key: string; from: number | null } | null = null;
  return (line, file, i) => {
    // Copied into a branch: the run it comes from counts it.
    if (line.includes('"forkedFrom":{')) return null;
    const usageLine = line.includes('"usage"');
    if (!usageLine && !line.includes('"type":"user"')) return null;
    const obj = parseRecord(line);
    if (!obj) return null;
    const ts = typeof obj.timestamp === 'string' && obj.timestamp ? Date.parse(obj.timestamp) : file.mtimeMs;
    if (!Number.isFinite(ts)) return null;
    // A subagent's lines may lie between those of the agent that started it.
    const sidechain = obj.isSidechain === true;
    if (obj.type === 'user' && !sidechain) askedAt = ts;
    const message = isRecord(obj.message) ? obj.message : null;
    const usage = message && isRecord(message.usage) ? message.usage : obj.usage;
    if (!isRecord(usage)) return null;
    const key = shortString(message?.id) ?? shortString(obj.uuid) ?? `${file.rel}:${i}`;
    if (!sidechain && current?.key !== key) {
      current = { key, from: askedAt };
      askedAt = null;
    }
    return {
      key,
      ts,
      tokens: {
        input: count(usage.input_tokens),
        output: count(usage.output_tokens),
        cacheRead: count(usage.cache_read_input_tokens),
        cacheCreation: count(usage.cache_creation_input_tokens),
      },
      ms: !sidechain && current && current.from !== null ? ts - current.from : null,
      model: shortString(message?.model),
      cacheHour: isRecord(usage.cache_creation) ? count(usage.cache_creation.ephemeral_1h_input_tokens) : 0,
      fast: usage.speed === 'fast',
    };
  };
}

const CLAUDE_PROJECTS = path.join('.claude', 'projects');
/** Claude Code's settings folder for models on the user's own servers, and OpenCode's logs. */
const LOCAL_CLAUDE_PROJECTS = path.join(CLAUDE_PROJECTS, 'emberline-local', 'projects');
const OPENCODE_LOGS = path.join(CLAUDE_PROJECTS, 'emberline-opencode');

/** The `.jsonl` files directly in `dir`. */
export const jsonlIn = async (realHome: string, dir: string): Promise<string[]> =>
  (await listDir(path.join(realHome, dir)))
    .filter((file) => file.isFile() && file.name.endsWith('.jsonl'))
    .map((file) => path.join(dir, file.name));

/** Claude's transcripts in each project folder of `dir`, those of a session's subagents included. */
async function claudeTranscripts(realHome: string, dir: string): Promise<string[]> {
  const rels: string[] = [];
  for (const project of await listDir(path.join(realHome, dir))) {
    if (!project.isDirectory()) continue;
    const folder = path.join(dir, project.name);
    rels.push(...(await jsonlIn(realHome, folder)));
    for (const session of await listDir(path.join(realHome, folder)))
      if (session.isDirectory())
        rels.push(...(await jsonlIn(realHome, path.join(folder, session.name, 'subagents'))));
  }
  return rels;
}

/** Claude's transcripts (`.claude/projects/<project>/<session>.jsonl`) of the last 7 days, deduplicated by message. */
async function claudeTokens(
  realHome: string,
  now: number,
  timeZone?: string,
  more: readonly Turn[] = [],
): Promise<ProviderTokenTelemetry> {
  const files = await recentFiles(
    realHome,
    await claudeTranscripts(realHome, CLAUDE_PROJECTS),
    now - 7 * DAY,
  );
  const turns = await scanTurns(realHome, 'claude', files, claudeReader);
  return telemetryOf([...turns, ...more], now, timeZone);
}

/** OpenCode's log: a step's tokens at its end, and when it began. */
export function openCodeReader(): LineReader {
  let startedAt: number | null = null;
  return (line, file, i) => {
    if (!line.includes('"step_')) return null;
    const obj = parseRecord(line);
    if (!obj) return null;
    const ts = typeof obj.timestamp === 'number' ? obj.timestamp : NaN;
    if (obj.type === 'step_start') startedAt = Number.isFinite(ts) ? ts : null;
    if (obj.type !== 'step_finish') return null;
    const from = startedAt;
    startedAt = null;
    const tokens = isRecord(obj.part) && isRecord(obj.part.tokens) ? obj.part.tokens : null;
    if (!tokens) return null;
    const cache = isRecord(tokens.cache) ? tokens.cache : {};
    return {
      key: `${file.rel}:${i}`,
      ts: Number.isFinite(ts) ? ts : file.mtimeMs,
      tokens: {
        input: count(tokens.input),
        output: count(tokens.output) + count(tokens.reasoning),
        cacheRead: count(cache.read),
        cacheCreation: count(cache.write),
      },
      ms: from !== null && Number.isFinite(ts) ? ts - from : null,
      model: null,
    };
  };
}

/** Models on the user's own servers: OpenCode's logs and Claude Code's transcripts of such runs. */
async function localTokens(
  realHome: string,
  now: number,
  timeZone?: string,
): Promise<ProviderTokenTelemetry> {
  const cutoff = now - 7 * DAY;
  const openCode = await recentFiles(realHome, await jsonlIn(realHome, OPENCODE_LOGS), cutoff);
  const claude = await recentFiles(
    realHome,
    await claudeTranscripts(realHome, LOCAL_CLAUDE_PROJECTS),
    cutoff,
  );
  return telemetryOf(
    [
      ...(await scanTurns(realHome, 'opencode', openCode, openCodeReader)),
      ...(await scanTurns(realHome, 'claude-local', claude, claudeReader)),
    ],
    now,
    timeZone,
  );
}

/** The transcript of one Antigravity conversation. */
export const antigravityTranscript = (id: string): string =>
  path.join('.gemini', 'antigravity-cli', 'brain', id, '.system_generated', 'logs', 'transcript.jsonl');

export function antigravityReader(): LineReader {
  return (line, file, i) => {
    if (!line.includes('"PLANNER_RESPONSE"')) return null;
    const obj = parseRecord(line);
    if (obj?.type !== 'PLANNER_RESPONSE') return null;
    const ts =
      typeof obj.created_at === 'string' && obj.created_at ? Date.parse(obj.created_at) : file.mtimeMs;
    const tokens = {
      input: count(obj.input_tokens),
      output: count(obj.output_tokens),
      cacheRead: count(obj.cache_read_tokens),
      cacheCreation: 0,
    };
    if (!Number.isFinite(ts) || tokens.input + tokens.output + tokens.cacheRead <= 0) return null;
    return { key: `${file.rel}:${i}`, ts, tokens, ms: null, model: shortString(obj.model) };
  };
}

/** Antigravity's transcripts (`.gemini/antigravity-cli/brain/<id>/.system_generated/logs/transcript.jsonl`) of the last 7 days. */
async function antigravityTokens(
  realHome: string,
  now: number,
  timeZone?: string,
): Promise<ProviderTokenTelemetry> {
  const brain = path.join('.gemini', 'antigravity-cli', 'brain');
  const rels = (await listDir(path.join(realHome, brain)))
    .filter((d) => d.isDirectory())
    .map((d) => antigravityTranscript(d.name));
  const files = await recentFiles(realHome, rels, now - 7 * DAY);
  return telemetryOf(await scanTurns(realHome, 'antigravity', files, antigravityReader), now, timeZone);
}

/** Codex's sessions (`.codex/sessions/<year>/<month>/<day>/rollout-*.jsonl`). */
export async function codexSessions(realHome: string): Promise<string[]> {
  let dirs = [path.join('.codex', 'sessions')];
  for (let depth = 0; depth < 3; depth++) {
    const next: string[] = [];
    for (const dir of dirs)
      for (const sub of await listDir(path.join(realHome, dir)))
        if (sub.isDirectory() && /^\d+$/.test(sub.name)) next.push(path.join(dir, sub.name));
    dirs = next;
  }
  const files: string[] = [];
  for (const dir of dirs) files.push(...(await jsonlIn(realHome, dir)));
  return files;
}

/** One of Codex's limits; null when it is absent or has no usable figure. */
function codexWindow(value: unknown, reportedAt: number): (ClaudeUsageWindow & { minutes: number }) | null {
  if (!isRecord(value)) return null;
  const { used_percent: used, window_minutes: minutes, resets_at: at, resets_in_seconds: within } = value;
  if (typeof used !== 'number' || !Number.isFinite(used) || typeof minutes !== 'number') return null;
  const resets =
    typeof at === 'number' ? at * 1000 : typeof within === 'number' ? reportedAt + within * 1000 : NaN;
  return {
    minutes,
    utilizationPercent: Math.min(100, Math.max(0, used)),
    // Beyond what a date can hold there is no date.
    resetsAt: Math.abs(resets) <= 8.64e15 ? new Date(resets).toISOString() : null,
    severity: 'normal',
  };
}

/** The limits in each Codex session's newest record, by file: a file is only read when it changed. */
interface CodexLimitRecord {
  ts: number;
  limits: Record<string, unknown>;
}
const codexRecords = new Map<string, CodexLimitRecord>();

/**
 * Codex's `token_count` records: the session's running totals (cached input is part of the input)
 * and the account's limits. A record can repeat the totals, so a turn is what they grew by.
 */
export function codexReader(onLimits?: (file: Candidate, record: CodexLimitRecord) => void): LineReader {
  let before = { input: 0, output: 0, cached: 0, written: 0 };
  let model: string | null = null;
  return (line, file, i) => {
    if (line.includes('"turn_context"')) {
      const obj = parseRecord(line);
      if (obj?.type === 'turn_context' && isRecord(obj.payload)) model = shortString(obj.payload.model);
      return null;
    }
    if (!line.includes('"token_count"')) return null;
    const obj = parseRecord(line);
    const payload = isRecord(obj?.payload) ? obj.payload : null;
    if (!obj || payload?.type !== 'token_count') return null;
    const ts = typeof obj.timestamp === 'string' ? Date.parse(obj.timestamp) : file.mtimeMs;
    if (!Number.isFinite(ts)) return null;
    if (isRecord(payload.rate_limits)) onLimits?.(file, { ts, limits: payload.rate_limits });
    const info = isRecord(payload.info) ? payload.info : null;
    const total = info && isRecord(info.total_token_usage) ? info.total_token_usage : null;
    if (!total) return null;
    const sum = {
      input: count(total.input_tokens),
      output: count(total.output_tokens),
      cached: count(total.cached_input_tokens),
      written: count(total.cache_write_input_tokens),
    };
    const grew = (key: keyof typeof sum) => Math.max(0, sum[key] - before[key]);
    const [input, output, cached, written] = [grew('input'), grew('output'), grew('cached'), grew('written')];
    before = sum;
    if (input + output === 0) return null;
    return {
      key: `${file.rel}:${i}`,
      ts,
      tokens: {
        input: Math.max(0, input - cached - written),
        output,
        cacheRead: cached,
        cacheCreation: written,
      },
      ms: null,
      model,
    };
  };
}

/** Codex's tokens of the last 7 days and its limits. */
async function codexUsage(
  realHome: string,
  now: number,
  timeZone?: string,
  more: readonly Turn[] = [],
): Promise<{ tokens: ProviderTokenTelemetry; limits: CodexLimits | null }> {
  const files = await recentFiles(realHome, await codexSessions(realHome), now - 7 * DAY);
  const idOf = (file: Candidate) => `${realHome}\0${file.rel}`;
  const turns = await scanTurns(realHome, 'codex', files, () =>
    codexReader((file, record) => codexRecords.set(idOf(file), record)),
  );

  const current = new Set(files.map(idOf));
  let newest: CodexLimitRecord | null = null;
  for (const [id, record] of codexRecords) {
    if (!id.startsWith(`${realHome}\0`)) continue;
    if (!current.has(id)) codexRecords.delete(id);
    else if (!newest || record.ts > newest.ts) newest = record;
  }
  const windows = newest
    ? [codexWindow(newest.limits.primary, newest.ts), codexWindow(newest.limits.secondary, newest.ts)]
    : [];
  // Codex names a window by its minutes, some versions a minute short.
  const near = (minutes: number): ClaudeUsageWindow | null => {
    const found = windows.find((w) => w && Math.abs(w.minutes - minutes) <= 1);
    if (!found) return null;
    const { utilizationPercent, resetsAt, severity } = found;
    return { utilizationPercent, resetsAt, severity };
  };
  const [fiveHour, sevenDay] = [near(300), near(7 * 24 * 60)];
  return {
    tokens: telemetryOf([...turns, ...more], now, timeZone),
    limits:
      newest && (fiveHour || sevenDay)
        ? { fiveHour, sevenDay, updatedAt: new Date(newest.ts).toISOString() }
        : null,
  };
}

export const realHomeOf = (homeDir: string): Promise<string | null> => realpath(homeDir).catch(() => null);

/**
 * Claude's plan (from `.claude/.credentials.json`; its tokens are never used or returned), its
 * limits as the CLI reported them to its status line (`.claude/emberline-rate-limits.json`, kept by
 * claude-statusline.mjs) and the token counts of its transcripts. Null when there is no home to
 * read (no runner-home mount); a missing, refused or malformed file gives null fields.
 */
export async function readClaudeUsage(homeDir: string, now = Date.now()): Promise<ClaudeUsage | null> {
  const realHome = await realHomeOf(homeOf('claude', homeDir));
  if (!realHome) return null;

  const [creds, limits, tokens] = await Promise.all([
    readSmallJson(realHome, path.join('.claude', '.credentials.json')),
    readSmallJson(realHome, path.join('.claude', 'emberline-rate-limits.json')),
    claudeTokens(realHome, now),
  ]);

  const oauth = isRecord(creds) && isRecord(creds.claudeAiOauth) ? creds.claudeAiOauth : null;
  const authenticated = Boolean(oauth?.accessToken);
  let tokenExpiresAt: string | null = null;
  if (authenticated && (typeof oauth?.expiresAt === 'number' || typeof oauth?.expiresAt === 'string')) {
    const expires = new Date(oauth.expiresAt);
    if (!Number.isNaN(expires.getTime())) tokenExpiresAt = expires.toISOString();
  }
  const limit = <K extends 'fiveHour' | 'sevenDay' | 'extraUsage'>(key: K): ClaudeUsageTelemetry[K] => {
    const parsed = ClaudeUsageTelemetry.shape[key].safeParse(isRecord(limits) ? limits[key] : undefined);
    return (parsed.success ? parsed.data : null) as ClaudeUsageTelemetry[K];
  };

  return {
    available: true,
    authenticated,
    subscriptionType: authenticated ? shortString(oauth?.subscriptionType) : null,
    rateLimitTier: authenticated ? shortString(oauth?.rateLimitTier) : null,
    tokenExpiresAt,
    fiveHour: limit('fiveHour'),
    sevenDay: limit('sevenDay'),
    extraUsage: limit('extraUsage'),
    hourlyTokens: tokens.hourlyTokens,
    dailyTokens: tokens.dailyTokens,
    weeklyTokens: tokens.weeklyTokens,
    limitsUpdatedAt: isRecord(limits) ? shortString(limits.updatedAt) : null,
    updatedAt: new Date(now).toISOString(),
  };
}

const CACHE_MS = 25_000;
let cached: { homeDir: string; at: number; value: ClaudeUsageTelemetry } | null = null;
let pending: { homeDir: string; promise: Promise<ClaudeUsageTelemetry> } | null = null;

interface TelemetryOptions {
  timeZone?: string;
  /** Answers the agents' logs do not have (usage/unsaved-answers.ts), since a moment. */
  unsaved?: (since: number) => { claude: Turn[]; codex: Turn[] };
}

async function readTelemetry(
  homeDir: string,
  { timeZone, unsaved }: TelemetryOptions,
): Promise<ClaudeUsageTelemetry> {
  const now = Date.now();
  const claude = await readClaudeUsage(homeDir, now);
  const base: ClaudeUsage = claude ?? {
    available: false,
    authenticated: false,
    subscriptionType: null,
    rateLimitTier: null,
    tokenExpiresAt: null,
    fiveHour: null,
    sevenDay: null,
    extraUsage: null,
    hourlyTokens: emptyBucket(),
    dailyTokens: emptyBucket(),
    weeklyTokens: emptyBucket(),
    updatedAt: new Date(now).toISOString(),
  };
  const [claudeHome, antigravityHome, codexHome, localHome] = await Promise.all(
    (['claude', 'antigravity', 'codex', 'local'] as const).map((of) => realHomeOf(homeOf(of, homeDir))),
  );
  if (!claudeHome || !antigravityHome || !codexHome || !localHome) return base;
  const more = unsaved?.(now - 7 * DAY) ?? { claude: [], codex: [] };
  const codex = await codexUsage(codexHome, now, timeZone, more.codex);
  return {
    ...base,
    providerTokens: {
      // Claude's transcripts were just read, so this comes from what that scan kept.
      claude: await claudeTokens(claudeHome, now, timeZone, more.claude),
      antigravity: await antigravityTokens(antigravityHome, now, timeZone),
      codex: codex.tokens,
      [LOCAL_MODELS_USAGE]: await localTokens(localHome, now, timeZone),
    },
    codexLimits: codex.limits,
  };
}

/**
 * The panel's answer (`/api/factory/claude-usage`): {@link readClaudeUsage} plus the other agents' token
 * counts and Codex's limits, kept for 25 s (a scan reads up to {@link MAX_SCAN_BYTES}); `forceRefresh` reads afresh.
 * Concurrent requests share one scan.
 */
export async function claudeUsageTelemetry(
  homeDir: string,
  opts: TelemetryOptions & { forceRefresh?: boolean } = {},
): Promise<ClaudeUsageTelemetry> {
  if (!opts.forceRefresh && cached?.homeDir === homeDir && Date.now() - cached.at < CACHE_MS)
    return cached.value;
  if (pending?.homeDir === homeDir) return pending.promise;
  const promise = readTelemetry(homeDir, opts).then((value) => {
    cached = { homeDir, at: Date.now(), value };
    return value;
  });
  pending = { homeDir, promise };
  try {
    return await promise;
  } finally {
    if (pending?.promise === promise) pending = null;
  }
}
