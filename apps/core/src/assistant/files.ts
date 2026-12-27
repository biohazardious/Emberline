/**
 * The files a person gives the assistant. The originals stay in core's data folder, where no agent
 * looks, until a task gets them. The model that answers is given what is in them: words as text, and
 * a small copy of each picture where its CLI can show one.
 */
import { randomUUID } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  ASSISTANT_FILE_LIMITS,
  type AssistantFile,
  formatMaterialSize,
  materialTypeLabel,
  mimeEssence,
  type SendAssistantMessageBody,
} from '@emberline/protocol';
import type { z } from 'zod';
import { execCommand, RUNNER_BIN, runnerSystemCommand } from '../command-exec.js';
import { decodeMaterials, matchesDeclaredType } from '../factory/materials.js';
import { badRequest } from '../errors.js';
import { clipText } from '../text/control-chars.js';

/** A file as its message keeps it. */
export interface StoredFile {
  name: string;
  mimeType: string;
  sizeBytes: number;
  /** The type of its small copy, when it is a picture. */
  view: string | null;
  /** The person deleted it. The entry stays, because a file's id counts its place. */
  gone?: boolean;
}

export interface NewFile extends StoredFile {
  bytes: Buffer;
  viewBytes: Buffer | null;
}

export type KnownFile = StoredFile & { id: string; messageId: number; index: number };

/** A picture, or a PDF without words in it, for a CLI that can show one. */
export interface Picture {
  mimeType: string;
  bytes: Buffer;
}

/** What a model is given of one file. */
export interface FileContent {
  id: string;
  name: string;
  about: string;
  text?: string;
  picture?: Picture;
}

/** The words of all files in one question. A shell variable, which carries the prompt, ends at 128 KB. */
const TEXT_BYTES_MAX = 60_000;
/** Longer than any text kept of one file. */
const EXTRACT_BYTES_MAX = 1024 * 1024;
const EXTRACT_TIMEOUT_MS = 30_000;
/** Pictures in one question. */
const PICTURES_MAX = ASSISTANT_FILE_LIMITS.maxFiles;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const VIEW_TYPES: readonly string[] = ['image/png', 'image/jpeg', 'image/webp'];
/** The parts of an Office file that hold its words. */
const OFFICE_PARTS: Record<string, string> = {
  docx: 'word/document.xml',
  odt: 'content.xml',
  pptx: 'ppt/slides/slide*.xml',
};

const extensionOf = (name: string): string => path.extname(name).slice(1).toLowerCase();

export const fileId = (messageId: number, index: number): string => `${messageId}-${index + 1}`;

export const knownFiles = (messageId: number, files: readonly StoredFile[] | null): KnownFile[] =>
  (files ?? []).map((file, index) => ({ ...file, id: fileId(messageId, index), messageId, index }));

export const shownFile = ({ id, name, mimeType, sizeBytes, view, gone }: KnownFile): AssistantFile => ({
  id,
  name,
  mimeType,
  sizeBytes,
  picture: view !== null && !gone,
  ...(gone ? { gone } : {}),
});

/** Decodes the files of a message and checks them again. */
export function decodeFiles(
  inputs: NonNullable<z.output<typeof SendAssistantMessageBody>['files']>,
): NewFile[] {
  const decoded = decodeMaterials(
    inputs.map(({ file }) => file),
    ASSISTANT_FILE_LIMITS,
  );
  return decoded.map((file, i) => {
    const view = inputs[i]!.view;
    if (!view) return { ...file, view: null, viewBytes: null };
    const viewBytes = Buffer.from(view.dataBase64, 'base64');
    if (!VIEW_TYPES.includes(view.mimeType) || !matchesDeclaredType(view.mimeType, viewBytes))
      throw badRequest(`${file.name} is not a picture that can be shown.`);
    return { ...file, view: view.mimeType, viewBytes };
  });
}

/**
 * The words of an Office file's XML: a line for each paragraph. No tag holds a `<`, and a search that
 * went on past one would take minutes on a file full of them.
 */
export function officeText(xml: string): string {
  return xml
    .replaceAll(/<(w:tab|text:tab)\b[^<>]*>/g, '\t')
    .replaceAll(/<(w:br|w:cr|a:br|text:line-break)\b[^<>]*>|<\/(w:p|a:p|text:p|text:h)>/g, '\n')
    .replaceAll(/<[^<>]*>/g, '')
    .replaceAll(/&#(?:x([0-9a-f]{1,6})|(\d{1,7}));/gi, (all, hex?: string, dec?: string) => {
      const code = hex ? parseInt(hex, 16) : Number(dec);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
    })
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&amp;', '&')
    .replaceAll(/\n{3,}/g, '\n\n')
    .trim();
}

/** The words of a plain text file; null when it is something else. */
function plainText(bytes: Buffer): string | null {
  const head = bytes.subarray(0, EXTRACT_BYTES_MAX);
  if (head.includes(0)) return null;
  try {
    // A character cut in two at the end is no fault of the file.
    return new TextDecoder('utf-8', { fatal: true }).decode(head, { stream: head.length < bytes.length });
  } catch {
    // Older Windows programs still write this one.
    const text = new TextDecoder('windows-1254').decode(head);
    // eslint-disable-next-line no-control-regex -- they tell a text from anything else
    return /[\u0001-\u0008\u000e-\u001f]/.test(text) ? null : text;
  }
}

/** Below core's data folder. */
export const ASSISTANT_FILES_DIR = 'assistant-files';

export class AssistantFiles {
  private readonly root: string;

  constructor(
    dataDir: string,
    /** A folder that the runner sees too. */
    private readonly shared: string,
  ) {
    this.root = path.join(dataDir, ASSISTANT_FILES_DIR);
  }

  private place(messageId: number, index: number, part: 'original' | 'view' | 'text' | 'unreadable'): string {
    return path.join(this.root, String(messageId), `${index + 1}.${part}`);
  }

  store(messageId: number, files: readonly NewFile[]): void {
    if (files.length === 0) return;
    const dir = path.join(this.root, String(messageId));
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    for (const [i, file] of files.entries()) {
      writeFileSync(this.place(messageId, i, 'original'), file.bytes, { mode: 0o600 });
      if (file.viewBytes) writeFileSync(this.place(messageId, i, 'view'), file.viewBytes, { mode: 0o600 });
    }
  }

  /** Removes one file, with everything made from it. */
  remove(messageId: number, index: number): void {
    for (const part of ['original', 'view', 'text', 'unreadable'] as const)
      rmSync(this.place(messageId, index, part), { force: true });
  }

  /** Removes what no message has any more. */
  sweep(kept: ReadonlySet<number>): void {
    if (!existsSync(this.root)) return;
    for (const name of readdirSync(this.root))
      if (!kept.has(Number(name))) rmSync(path.join(this.root, name), { recursive: true, force: true });
  }

  /** Removes the copies for the runner that stayed when core stopped while they were in use. */
  clearShared(): void {
    if (!existsSync(this.shared)) return;
    for (const name of readdirSync(this.shared))
      if (UUID.test(name)) rmSync(path.join(this.shared, name), { recursive: true, force: true });
  }

  /** Null when it is gone, as after a restored backup. */
  read({ messageId, index }: KnownFile, part: 'original' | 'view' = 'original'): Buffer | null {
    try {
      return readFileSync(this.place(messageId, index, part));
    } catch {
      return null;
    }
  }

  /** The words in a file; an empty text when there are none, null when Emberline cannot read it. */
  private async textOf(file: KnownFile, bytes: Buffer): Promise<string | null> {
    const kept = this.place(file.messageId, file.index, 'text');
    if (existsSync(kept)) return readFileSync(kept, 'utf8');
    const failed = this.place(file.messageId, file.index, 'unreadable');
    if (existsSync(failed)) return null;
    const text = await this.extract(file, bytes);
    // Once is enough: the file is the same with the next message.
    writeFileSync(text === null ? failed : kept, text ?? '', { mode: 0o600 });
    return text;
  }

  private async extract(file: KnownFile, bytes: Buffer): Promise<string | null> {
    const part = OFFICE_PARTS[extensionOf(file.name)];
    const pdf = mimeEssence(file.mimeType) === 'application/pdf' || extensionOf(file.name) === 'pdf';
    if (!part && !pdf) return plainText(bytes);
    // A strange file is taken apart beside the agents, never in core.
    return this.withShared([{ name: 'file', bytes }], async ([at], cwd) => {
      const result = await execCommand({
        ...runnerSystemCommand({
          file: pdf ? RUNNER_BIN.pdftotext : RUNNER_BIN.unzip,
          args: pdf ? ['-q', '-enc', 'UTF-8', at!, '-'] : ['-p', at!, part!],
          cwd,
          timeoutMs: EXTRACT_TIMEOUT_MS,
        }),
        maxOutputBytes: EXTRACT_BYTES_MAX,
      });
      if (result.timedOut || (result.exitCode !== 0 && !result.stdout)) return null;
      return pdf ? result.stdout.replaceAll('\f', '\n').trim() : officeText(result.stdout);
    }).catch(() => null);
  }

  /** Puts files where the runner can read them for as long as `use` takes. */
  async withShared<T>(
    files: readonly { name: string; bytes: Buffer }[],
    use: (paths: string[], dir: string) => Promise<T>,
  ): Promise<T> {
    const dir = path.join(this.shared, randomUUID());
    mkdirSync(dir, { recursive: true });
    try {
      const paths = files.map(({ name, bytes }) => {
        const at = path.join(dir, name);
        writeFileSync(at, bytes);
        // Agents run as another user than core.
        chmodSync(at, 0o644);
        return at;
      });
      return await use(paths, dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  /** What a model is given of these files, the first ones first when not all of it fits. */
  async contents(
    files: readonly KnownFile[],
    { pictures, documents }: { pictures: boolean; documents: boolean },
  ): Promise<FileContent[]> {
    let room = TEXT_BYTES_MAX;
    let shown = 0;
    const out: FileContent[] = [];
    for (const file of files) {
      const about = `${materialTypeLabel(file.mimeType)}, ${formatMaterialSize(file.sizeBytes)}`;
      const base = { id: file.id, name: file.name, about };
      const show = (picture: Picture | null) => {
        if (!picture || shown >= PICTURES_MAX) return out.push(base);
        shown += 1;
        return out.push({ ...base, picture });
      };
      const bytes = this.read(file);
      if (!bytes) {
        out.push({ ...base, about: file.gone ? 'deleted by the person' : `${about}, no longer there` });
        continue;
      }
      if (file.view) {
        const view = pictures ? this.read(file, 'view') : null;
        show(view && { mimeType: file.view, bytes: view });
        continue;
      }
      const text = await this.textOf(file, bytes);
      if (text) {
        const kept = clipBytes(text, room);
        room -= Buffer.byteLength(kept);
        out.push(kept ? { ...base, text: kept, about: kept === text ? about : `${about}, cut` } : base);
        continue;
      }
      // A scan: a PDF of pictures.
      const scan = text === '' && documents;
      show(scan ? { mimeType: 'application/pdf', bytes } : null);
    }
    return out;
  }
}

/** The start of a text in at most `max` bytes. */
function clipBytes(text: string, max: number): string {
  if (Buffer.byteLength(text) <= max) return text;
  if (max < 200) return '';
  let kept = clipText(text, max);
  while (Buffer.byteLength(kept) > max) kept = kept.slice(0, Math.floor(kept.length * 0.9));
  return `${kept}\n…`;
}
