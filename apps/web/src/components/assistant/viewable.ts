import type { AssistantFile } from '@emberline/protocol';
import { isPdf } from '../../filePreview';

/** What nothing here can show; anything else may be a picture or text. */
const NOT_SHOWN =
  /\.(docx?|dotx?|xls[xmb]?|xltx?|ppt[xm]?|potx?|od[tspg]|rtf|pages|numbers|key|epub|zip|tar|t?gz|bz2|xz|7z|rar|jar|war|apk|aab|ipa|exe|msi|dmg|iso|img|bin|dll|so|dylib|wasm|class|dex|mp3|wav|ogg|flac|m4a|aac|mp4|webm|mov|mkv|avi|woff2?|ttf|otf|eot|sqlite3?|db|psd|ai|sketch|fig)$/i;

/** How a file opens: over the chat, in a tab of the browser's own PDF viewer, or not at all. */
export function opensIn({ name, mimeType }: Pick<AssistantFile, 'name' | 'mimeType'>): 'here' | 'tab' | null {
  // Never in a frame here: a link in a PDF would take the whole Emberline tab along.
  if (isPdf(name) || mimeType === 'application/pdf') return navigator.pdfViewerEnabled ? 'tab' : null;
  return NOT_SHOWN.test(name) ? null : 'here';
}
