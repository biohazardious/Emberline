import { ASSISTANT_FILE_LIMITS, ASSISTANT_VIEW, pictureTokens } from '@emberline/protocol';
import { useState } from 'react';
import {
  addMaterials,
  bytesToBase64,
  encodeMaterials,
  type MaterialCandidate,
  type WizardMaterial,
} from '../wizard/materials';

const PICTURE = /^image\//;
const TEXT = /^(text\/|application\/(json|xml|yaml))|\.(md|txt|csv|json|ya?ml|xml|log)$/i;
/** Core hands on no more words than these in one question. */
const TEXT_BYTES_MAX = 60_000;

interface View {
  mimeType: string;
  bytes: Uint8Array;
  tokens: number;
}

const toBlob = (canvas: HTMLCanvasElement, type: string, quality?: number) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));

/** A copy of a picture that is small enough for every model; null when this browser cannot open it. */
async function smallCopy(file: WizardMaterial): Promise<View | null> {
  if (!PICTURE.test(file.mimeType)) return null;
  let url: string | undefined;
  try {
    url = URL.createObjectURL(file.file);
    const image = new Image();
    image.src = url;
    await image.decode();
    const [w, h] = [image.naturalWidth || 512, image.naturalHeight || 512];
    // A drawing has no pixels of its own: it is drawn large enough to be seen well.
    const scale = Math.min(
      ASSISTANT_VIEW.maxPixels / Math.max(w, h),
      file.kind === 'svg' ? Math.max(1, 512 / Math.max(w, h)) : 1,
    );
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    let blob = file.mimeType === 'image/jpeg' ? null : await toBlob(canvas, 'image/png');
    if (!blob || blob.size > ASSISTANT_VIEW.maxBytes) {
      // JPEG has no transparency, which would turn black.
      context.globalCompositeOperation = 'destination-over';
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      for (const quality of [0.85, 0.6, 0.35]) {
        blob = await toBlob(canvas, 'image/jpeg', quality);
        if (blob && blob.size <= ASSISTANT_VIEW.maxBytes) break;
      }
    }
    if (!blob || blob.size > ASSISTANT_VIEW.maxBytes) return null;
    return {
      mimeType: blob.type,
      bytes: new Uint8Array(await blob.arrayBuffer()),
      tokens: pictureTokens(canvas.width, canvas.height),
    };
  } catch {
    return null;
  } finally {
    if (url) URL.revokeObjectURL(url);
  }
}

export interface ChatFile extends WizardMaterial {
  view: Promise<View | null>;
  /** Roughly what the model reads for it; undefined while or where nobody knows. */
  tokens?: number;
}

/** The files for the next message. */
const NONE: never[] = [];

/** Each chat has its own, so that none is sent to another project by mistake. */
export function useChatFiles(chat: string) {
  const [filesOf, setFilesOf] = useState<Readonly<Record<string, ChatFile[]>>>({});
  const [problemsOf, setProblemsOf] = useState<Readonly<Record<string, string[]>>>({});
  const files = filesOf[chat] ?? NONE;
  const problems = problemsOf[chat] ?? NONE;
  const setFiles = (next: (before: ChatFile[]) => ChatFile[]) =>
    setFilesOf((all) => ({ ...all, [chat]: next(all[chat] ?? NONE) }));
  const setProblems = (next: string[]) => setProblemsOf((all) => ({ ...all, [chat]: next }));
  return {
    files,
    problems,
    add: (candidates: readonly MaterialCandidate[]) => {
      const result = addMaterials(files, candidates, undefined, ASSISTANT_FILE_LIMITS);
      const added = result.added.map((file): ChatFile => {
        const view = smallCopy(file);
        void view.then((copy) => {
          if (copy) setFiles((all) => all.map((f) => (f.id === file.id ? { ...f, tokens: copy.tokens } : f)));
        });
        const text = file.kind === 'other' && (TEXT.test(file.mimeType) || TEXT.test(file.name));
        return {
          ...file,
          view,
          ...(text ? { tokens: Math.ceil(Math.min(file.sizeBytes, TEXT_BYTES_MAX) / 4) } : {}),
        };
      });
      setFiles((before) => [...before, ...added]);
      setProblems(result.problems);
    },
    remove: (id: string) => {
      setFiles((before) => before.filter((file) => file.id !== id));
      setProblems([]);
    },
    clear: () => {
      setFiles(() => []);
      setProblems([]);
    },
    /** As the message carries them. */
    encode: async () => {
      const originals = await encodeMaterials(files);
      const views = await Promise.all(files.map((file) => file.view));
      return originals.map((file, i) => {
        const view = views[i];
        return {
          file,
          view: view ? { mimeType: view.mimeType, dataBase64: bytesToBase64(view.bytes) } : null,
        };
      });
    },
  };
}

export type ChatFiles = ReturnType<typeof useChatFiles>;
