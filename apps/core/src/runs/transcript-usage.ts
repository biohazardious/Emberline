import { closeSync, fstatSync, openSync, readSync, realpathSync } from 'node:fs';
import { sessionLog } from '../sign-ins.js';

/** Agent transcripts live here (the runner's home, mounted read-only into core at the same path). */
export const TRANSCRIPTS_ROOT = '/home/node/.claude/projects';
/** Larger transcripts are not parsed for telemetry (estimates are used instead). */
export const MAX_TRANSCRIPT_BYTES = 64 * 1024 * 1024;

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

interface CacheEntry {
  ino: number;
  offset: number;
  /** Bytes after the last newline, completed by the next read. */
  carry: string;
  usage: TranscriptUsage;
  /** The message counted last: Claude logs a message once per block, each time with its usage. */
  last: { id: string; usage: TranscriptUsage } | null;
  /** When OpenCode's open step began, and the time its finished steps took. */
  stepAt: number | null;
  stepsMs: number;
}

const cache = new Map<string, CacheEntry>();
/** Files remembered; the one read longest ago is read from its start again. */
const CACHE_MAX = 2_000;

/** OpenCode's own log: each step with its tokens, as `opencode run --format json` prints them. */
function addOpenCodeLine(entry: CacheEntry, line: string): void {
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

function addLine(entry: CacheEntry, line: string): void {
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

/**
 * Token totals of a transcript. B15: results are cached per file and only the bytes appended since
 * the last call are read, so listing runs no longer re-reads every transcript from the start.
 */
export function readTranscriptUsage(logged: string, projects = TRANSCRIPTS_ROOT): TranscriptUsage | null {
  const log = sessionLog(logged, projects);
  if (!log) return null;
  let fd: number | undefined;
  try {
    // The real path must stay inside the root too (a symlink planted by an agent).
    const real = realpathSync(log.file);
    if (!real.startsWith(`${realpathSync(log.root)}/`)) return null;
    fd = openSync(real, 'r');
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > MAX_TRANSCRIPT_BYTES) return null;

    let entry = cache.get(real);
    if (!entry || entry.ino !== stat.ino || stat.size < entry.offset) {
      entry = {
        ino: stat.ino,
        offset: 0,
        carry: '',
        usage: { inputTokens: 0, outputTokens: 0, cachedTokens: 0 },
        last: null,
        stepAt: null,
        stepsMs: 0,
      };
    }
    cache.delete(real);
    cache.set(real, entry);
    if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!);
    if (stat.size > entry.offset) {
      const buffer = Buffer.alloc(stat.size - entry.offset);
      const read = readSync(fd, buffer, 0, buffer.length, entry.offset);
      entry.offset += read;
      const text = entry.carry + buffer.subarray(0, read).toString('utf8');
      const lines = text.split('\n');
      entry.carry = lines.pop() ?? '';
      for (const line of lines) addLine(entry, line);
    }
    return { ...entry.usage };
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/** Only the tail of a transcript is searched for the final answer. */
const FINAL_TEXT_TAIL_BYTES = 4 * 1024 * 1024;

/**
 * The text of the agent's last assistant message, read from the end of its transcript. Hook payloads
 * only carry a truncated copy in older runs, so this is how the full final answer is recovered.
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
    const length = Math.min(stat.size, FINAL_TEXT_TAIL_BYTES);
    const buffer = Buffer.alloc(length);
    const read = readSync(fd, buffer, 0, length, stat.size - length);
    const lines = buffer.subarray(0, read).toString('utf8').split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i];
      if (!line) continue;
      try {
        // OpenCode's log has the text alone, whole, as an entry of its own.
        if (line.includes('"text"') && !line.includes('"assistant"')) {
          const { type, part } = JSON.parse(line) as { type?: string; part?: { text?: unknown } };
          if (type === 'text' && typeof part?.text === 'string' && part.text.trim()) return part.text.trim();
          continue;
        }
        if (!line.includes('"assistant"')) continue;
        const entry = JSON.parse(line) as { type?: string; message?: { content?: unknown } };
        if (entry.type !== 'assistant' || !Array.isArray(entry.message?.content)) continue;
        const text = (entry.message.content as { type?: string; text?: unknown }[])
          .filter((part) => part.type === 'text' && typeof part.text === 'string')
          .map((part) => part.text as string)
          .join('\n')
          .trim();
        if (text) return text;
      } catch {
        // The first line of the tail can be cut in half; skip anything unparsable.
      }
    }
    return null;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}
