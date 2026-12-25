/** Both sides of a changed picture, for the views that otherwise compare lines. */
import type { PictureSide } from '@emberline/protocol';
import { mimeTypeOf } from '../factory/files.js';

/** A larger picture is named with its size only: it travels inside the diff's answer. */
export const MAX_PICTURE_BYTES = 8 * 1024 * 1024;

/** The type of a picture the browser draws from its bytes, by its name. A drawing (svg) is text. */
export function pictureType(name: string): string | null {
  const type = mimeTypeOf(name);
  return type.startsWith('image/') && type !== 'image/svg+xml' ? type : null;
}

export function pictureSide(type: string, bytes: Buffer): PictureSide {
  return {
    url: bytes.length > MAX_PICTURE_BYTES ? null : `data:${type};base64,${bytes.toString('base64')}`,
    sizeBytes: bytes.length,
  };
}
