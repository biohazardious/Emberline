import path from 'node:path';
import { type OpenedFile, openVerifiedFile } from '../outputs/safe-fs.js';

/** A longer line is skipped as a whole. */
export const MAX_LINE_BYTES = 4 * 1024 * 1024;
const CHUNK = 256 * 1024;

export interface Candidate {
  rel: string;
  mtimeMs: number;
  size: number;
  /** Tells a new file in the place of an old one. */
  ino?: number;
}

/** `rel` below the real home, opened as {@link openVerifiedFile} does; null when missing or refused. */
export async function openUnder(realHome: string, rel: string): Promise<OpenedFile | null> {
  const abs = path.join(realHome, rel);
  return openVerifiedFile(abs, abs).catch(() => null);
}

/** The lines of a log that grows: each is told once, and only what the log grew by is read. */
export class LineTail {
  private offset = 0;
  private ino: number | undefined;
  private index = 0;
  private parts: Buffer[] = [];
  private length = 0;
  /** The last line had no end yet and was told all the same. */
  private told = false;
  /** Until the next line ends: reading began in the middle of this one. */
  private cut = false;
  /** One read at a time: two would tell the same lines twice. */
  private reading: Promise<unknown> = Promise.resolve();

  constructor(private readonly onLine: (line: string, index: number, file: Candidate) => void) {}

  /**
   * Tells the lines since the last call and resolves with the bytes read. Of a log not read before, at
   * most its newest `maxBytes`. Null when the file is refused; `false` when it is another one than the
   * one read before, or shorter than what was read of it.
   */
  read(realHome: string, file: Candidate, maxBytes = Infinity): Promise<number | null | false> {
    const next = this.reading.then(() => this.readOn(realHome, file, maxBytes));
    this.reading = next.catch(() => undefined);
    return next;
  }

  private async readOn(realHome: string, file: Candidate, maxBytes: number): Promise<number | null | false> {
    if (file.size < this.offset || (this.offset > 0 && this.ino !== file.ino)) return false;
    this.ino = file.ino;
    if (file.size === this.offset) return 0;
    const opened = await openUnder(realHome, file.rel);
    if (!opened) return null;
    let bytes = 0;
    try {
      if (this.offset === 0 && opened.size > maxBytes) {
        this.offset = opened.size - maxBytes;
        this.cut = true;
      }
      const buffer = Buffer.alloc(Math.min(CHUNK, Math.max(1, opened.size - this.offset)));
      while (this.offset < opened.size) {
        const want = Math.min(buffer.length, opened.size - this.offset);
        const { bytesRead } = await opened.handle.read(buffer, 0, want, this.offset);
        if (bytesRead === 0) break;
        this.offset += bytesRead;
        bytes += bytesRead;
        this.take(buffer.subarray(0, bytesRead), file);
      }
    } catch {
      // A file that cannot be read to its end counts as far as it was read.
    } finally {
      await opened.handle.close().catch(() => undefined);
    }
    this.last(file);
    return bytes;
  }

  private take(chunk: Buffer, file: Candidate): void {
    let from = 0;
    for (let nl = chunk.indexOf(10); nl !== -1; nl = chunk.indexOf(10, from)) {
      this.keep(chunk.subarray(from, nl));
      // A line that is too long is skipped, but counted.
      if (!this.cut) {
        if (!this.told && this.length <= MAX_LINE_BYTES) this.tell(file);
        this.index += 1;
      }
      this.cut = false;
      this.told = false;
      this.parts = [];
      this.length = 0;
      from = nl + 1;
    }
    this.keep(chunk.subarray(from));
  }

  private keep(piece: Buffer): void {
    if (this.told) return;
    this.length += piece.length;
    if (this.length > MAX_LINE_BYTES) this.parts = [];
    else if (piece.length > 0) this.parts.push(Buffer.from(piece));
  }

  /** A finished log may end without a newline. Half a line is no JSON, so a whole one is known by that. */
  private last(file: Candidate): void {
    if (this.cut || this.told || this.length === 0 || this.length > MAX_LINE_BYTES) return;
    const line = Buffer.concat(this.parts).toString('utf8');
    if (!line.trimEnd().endsWith('}')) return;
    try {
      JSON.parse(line);
    } catch {
      return;
    }
    this.tell(file);
    this.told = true;
    this.parts = [];
  }

  private tell(file: Candidate): void {
    this.onLine(Buffer.concat(this.parts).toString('utf8'), this.index, file);
  }
}
