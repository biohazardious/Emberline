import { closeSync, fstatSync, openSync, readSync, realpathSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { eq } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { runTranscriptUsage } from '../db/schema.js';
import { sessionLog } from '../sign-ins.js';

/** Agent transcripts live here (the runner's home, mounted read-only into core at the same path). */
export const TRANSCRIPTS_ROOT = '/home/node/.claude/projects';
/** Larger transcripts are not parsed for telemetry (estimates are used instead). */
export const MAX_TRANSCRIPT_BYTES = 64 * 1024 * 1024;
/** More than this is read in the background, in pieces that let other work through. */
const READ_NOW_BYTES = 512 * 1024;
const PIECE_BYTES = 256 * 1024;
/** A run at work has its figures stored after this many new bytes, so that a restart reads little again. */
const STORE_AFTER_BYTES = 1024 * 1024;

export interface TranscriptUsage {
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  /** Output tokens per second of the model's own time; only an OpenCode log says how long that was. */
  tokensPerSecond?: number;
}

/** Whether core keeps the `transcript_path` of a hook payload (see {@link sessionLog}). */
export const isAcceptableTranscriptPath = (candidate: string, root = TRANSCRIPTS_ROOT): boolean =>
  sessionLog(candidate, root) !== null;

/** What was counted of a transcript so far, and what the next line needs to be counted right. */
export interface UsageSoFar {
  usage: TranscriptUsage;
  /** The message counted last: Claude logs a message once per block, each time with its usage. */
  last: { id: string; usage: TranscriptUsage } | null;
  /** When OpenCode's open step began, and the time its finished steps took. */
  stepAt: number | null;
  stepsMs: number;
}

interface CacheEntry extends UsageSoFar {
  ino: number;
  /** Everything before it is counted; a line that has no end yet is read again. */
  offset: number;
  /** How far the stored figures reach. */
  storedTo: number;
  /** Set while the rest is read in the background. */
  reading?: Promise<void>;
  /** Reading on failed; it is not tried again until core starts anew. */
  failed?: boolean;
}

const cache = new Map<string, CacheEntry>();
/** Files remembered; the one read longest ago is looked up again. */
const CACHE_MAX = 2_000;

/** OpenCode's own log: each step with its tokens, as `opencode run --format json` prints them. */
function addOpenCodeLine(entry: UsageSoFar, line: string): void {
  try {
    const { type, timestamp, part } = JSON.parse(line) as {
      type?: string;
      timestamp?: number;
      part?: {
        tokens?: { input?: number; output?: number; reasoning?: number; cache?: Record<string, number> };
      };
    };
    if (type === 'step_start') entry.stepAt = Number(timestamp) || null;
    if (type !== 'step_finish' || !part?.tokens) return;
    const { tokens } = part;
    entry.usage.inputTokens += Number(tokens.input ?? 0);
    entry.usage.outputTokens += Number(tokens.output ?? 0) + Number(tokens.reasoning ?? 0);
    entry.usage.cachedTokens += Number(tokens.cache?.read ?? 0) + Number(tokens.cache?.write ?? 0);
    if (entry.stepAt && Number(timestamp) > entry.stepAt) entry.stepsMs += Number(timestamp) - entry.stepAt;
    entry.stepAt = null;
    if (entry.stepsMs > 0)
      entry.usage.tokensPerSecond = Math.round((entry.usage.outputTokens / entry.stepsMs) * 10_000) / 10;
  } catch {
    // Partial or malformed line.
  }
}

function addLine(entry: UsageSoFar, line: string): void {
  if (line.includes('"step_')) return addOpenCodeLine(entry, line);
  const { usage } = entry;
  // Copied from the run this one branched from, which counts it.
  if (!line.includes('"usage"') || line.includes('"forkedFrom":{')) return;
  try {
    const parsed = JSON.parse(line) as {
      message?: { id?: unknown; usage?: Record<string, number> };
      usage?: Record<string, number>;
    };
    const u = parsed.message?.usage ?? parsed.usage;
    if (!u) return;
    const own: TranscriptUsage = {
      inputTokens: Number(u.input_tokens ?? 0),
      outputTokens: Number(u.output_tokens ?? 0),
      cachedTokens: Number(u.cache_read_input_tokens ?? 0) + Number(u.cache_creation_input_tokens ?? 0),
    };
    const id = typeof parsed.message?.id === 'string' ? parsed.message.id : null;
    const before = id !== null && entry.last?.id === id ? entry.last.usage : null;
    for (const key of ['inputTokens', 'outputTokens', 'cachedTokens'] as const)
      usage[key] += own[key] - (before?.[key] ?? 0);
    entry.last = id === null ? null : { id, usage: own };
  } catch {
    // Partial or malformed line.
  }
}

/** Counts the whole lines of `chunk`, which begins at the entry's offset; returns the bytes they took. */
function addLines(entry: CacheEntry, chunk: Buffer): number {
  const end = chunk.lastIndexOf(10) + 1;
  for (const line of chunk.toString('utf8', 0, end).split('\n')) addLine(entry, line);
  entry.offset += end;
  return end;
}

/** Where the figures of a run are kept over a restart. */
export interface UsageStore {
  db: Db;
  runId: string;
  /** Nothing is written to its transcript any more, as far as is known. */
  ended: boolean;
}

function stored({ db, runId }: UsageStore, file: string): CacheEntry | undefined {
  const row = db.select().from(runTranscriptUsage).where(eq(runTranscriptUsage.runId, runId)).get();
  if (row?.file !== file) return undefined;
  return { ino: row.ino, offset: row.readTo, storedTo: row.readTo, ...row.soFar };
}

function store({ db, runId, ended }: UsageStore, file: string, entry: CacheEntry): void {
  const grown = entry.offset - entry.storedTo;
  if (grown <= 0 || (!ended && grown < STORE_AFTER_BYTES)) return;
  const { usage, last, stepAt, stepsMs } = entry;
  const values = { file, ino: entry.ino, readTo: entry.offset, soFar: { usage, last, stepAt, stepsMs } };
  try {
    db.insert(runTranscriptUsage)
      .values({ runId, ...values })
      .onConflictDoUpdate({ target: runTranscriptUsage.runId, set: values })
      .run();
    entry.storedTo = entry.offset;
  } catch {
    // The run was removed meanwhile, or the database closed: nothing is lost but the time to read it again.
  }
}

async function readOn(real: string, entry: CacheEntry, to: number, keep?: UsageStore): Promise<void> {
  const handle = await open(real, 'r');
  try {
    if ((await handle.stat()).ino !== entry.ino) throw new Error('another file');
    let rest: Buffer = Buffer.alloc(0);
    for (let at = entry.offset; at < to;) {
      const piece = Buffer.alloc(Math.min(PIECE_BYTES, to - at));
      const { bytesRead } = await handle.read(piece, 0, piece.length, at);
      if (bytesRead === 0) break;
      at += bytesRead;
      const chunk = Buffer.concat([rest, piece.subarray(0, bytesRead)]);
      rest = chunk.subarray(addLines(entry, chunk));
    }
    if (keep) store(keep, real, entry);
  } finally {
    await handle.close().catch(() => undefined);
  }
}

/** One after the other: many runs are listed at once after a start. */
let queue: Promise<unknown> = Promise.resolve();
let waiting = 0;

export const readingTranscripts = (): boolean => waiting > 0;

/** Resolves once all transcripts are read that were found to have much to read. */
export async function transcriptsRead(): Promise<void> {
  while (waiting > 0) await queue;
}

export interface UsageRead {
  /** Null while nothing is known, and when the transcript cannot be read. */
  usage: TranscriptUsage | null;
  /** The rest is being read in the background. */
  behind: boolean;
}

const NOTHING: UsageRead = { usage: null, behind: false };

/**
 * Token totals of a transcript. Only the bytes appended since the last call are read: what was counted
 * is remembered, and with `keep` also over a restart. A lot of them is read in the background, and the
 * totals are those of the part that is read.
 */
export function transcriptUsage(logged: string, projects = TRANSCRIPTS_ROOT, keep?: UsageStore): UsageRead {
  const log = sessionLog(logged, projects);
  if (!log) return NOTHING;
  let fd: number | undefined;
  try {
    // The real path must stay inside the root too (a symlink planted by an agent).
    const real = realpathSync(log.file);
    if (!real.startsWith(`${realpathSync(log.root)}/`)) return NOTHING;
    fd = openSync(real, 'r');
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > MAX_TRANSCRIPT_BYTES) return NOTHING;

    let entry = cache.get(real) ?? (keep && stored(keep, real));
    if (!entry || entry.ino !== stat.ino || stat.size < entry.offset) {
      entry = {
        ino: stat.ino,
        offset: 0,
        storedTo: 0,
        usage: { inputTokens: 0, outputTokens: 0, cachedTokens: 0 },
        last: null,
        stepAt: null,
        stepsMs: 0,
      };
    }
    cache.delete(real);
    cache.set(real, entry);
    if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!);
    const now = entry;
    if (now.failed) return NOTHING;
    if (!now.reading && stat.size - now.offset > READ_NOW_BYTES) {
      waiting += 1;
      now.reading = queue
        .then(() => readOn(real, now, stat.size, keep))
        .catch(() => void (now.failed = true))
        .finally(() => {
          now.reading = undefined;
          waiting -= 1;
        });
      queue = now.reading;
    } else if (!now.reading && stat.size > now.offset) {
      const buffer = Buffer.alloc(stat.size - now.offset);
      addLines(now, buffer.subarray(0, readSync(fd, buffer, 0, buffer.length, now.offset)));
      if (keep) store(keep, real, now);
    }
    const behind = now.reading !== undefined;
    return { usage: behind && now.offset === 0 ? null : { ...now.usage }, behind };
  } catch {
    return NOTHING;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/** {@link transcriptUsage} where it does not matter that the newest part may still be missing. */
export const readTranscriptUsage = (
  logged: string,
  projects = TRANSCRIPTS_ROOT,
  keep?: UsageStore,
): TranscriptUsage | null => transcriptUsage(logged, projects, keep).usage;

/** Only the tail of a transcript is searched for the final answer. */
const FINAL_TEXT_TAIL_BYTES = 4 * 1024 * 1024;

/** The text a line of a transcript has of the assistant, or null. */
function assistantText(line: string): string | null {
  try {
    // OpenCode's log has the text alone, whole, as an entry of its own.
    if (line.includes('"text"') && !line.includes('"assistant"')) {
      const { type, part } = JSON.parse(line) as { type?: string; part?: { text?: unknown } };
      return (type === 'text' && typeof part?.text === 'string' && part.text.trim()) || null;
    }
    if (!line.includes('"assistant"')) return null;
    const entry = JSON.parse(line) as { type?: string; message?: { content?: unknown } };
    if (entry.type !== 'assistant' || !Array.isArray(entry.message?.content)) return null;
    return (
      (entry.message.content as { type?: string; text?: unknown }[])
        .filter((part) => part.type === 'text' && typeof part.text === 'string')
        .map((part) => part.text as string)
        .join('\n')
        .trim() || null
    );
  } catch {
    // Half a line, or one that is no JSON.
    return null;
  }
}

/** The last answer found in each transcript, and how far it was searched. */
const answers = new Map<string, { ino: number; through: number; text: string | null }>();
const ANSWERS_MAX = 200;

/**
 * The text of the agent's last assistant message, searched from the end of its transcript. Hook
 * payloads only carry a truncated copy in older runs, so this is how the full final answer is
 * recovered. Asked again, only what the transcript grew by is searched.
 */
export function readLastAssistantText(logged: string, projects = TRANSCRIPTS_ROOT): string | null {
  const log = sessionLog(logged, projects);
  if (!log) return null;
  let fd: number | undefined;
  try {
    const real = realpathSync(log.file);
    if (!real.startsWith(`${realpathSync(log.root)}/`)) return null;
    fd = openSync(real, 'r');
    const stat = fstatSync(fd);
    if (!stat.isFile()) return null;
    const known = answers.get(real);
    const before = known?.ino === stat.ino && known.through <= stat.size ? known : undefined;
    const start = Math.max(before?.through ?? 0, stat.size - FINAL_TEXT_TAIL_BYTES);

    let text: string | null = null;
    // Lines are only remembered as searched up to the last one that has its end.
    let through = before?.through ?? 0;
    let ended = false;
    // What was read of the line that the pieces after this one began with.
    let rest: Buffer = Buffer.alloc(0);
    for (let to = stat.size; to > start && text === null;) {
      const piece = Buffer.alloc(Math.min(PIECE_BYTES, to - start));
      const read = readSync(fd, piece, 0, piece.length, to - piece.length);
      if (read < piece.length) break;
      to -= read;
      const chunk = Buffer.concat([piece, rest]);
      const newline = chunk.lastIndexOf(10);
      if (!ended && newline !== -1) {
        ended = true;
        through = to + newline + 1;
      }
      const first = to === start ? 0 : chunk.indexOf(10) + 1;
      if (first === 0 && to > start) {
        rest = chunk;
        continue;
      }
      const lines = chunk.toString('utf8', first).split('\n');
      for (let i = lines.length - 1; i >= 0 && text === null; i--) text = assistantText(lines[i]!);
      rest = chunk.subarray(0, first);
    }
    text ??= before?.text ?? null;
    answers.delete(real);
    answers.set(real, { ino: stat.ino, through, text });
    if (answers.size > ANSWERS_MAX) answers.delete(answers.keys().next().value!);
    return text;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}
