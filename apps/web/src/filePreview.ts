/**
 * What the previews of Code > Files are built from. Any repository or agent may have written the
 * files, so nothing here runs or fetches what one of them names on the internet.
 */

export type TextPreviewKind = 'markdown' | 'html' | 'svg' | 'table';

const KIND_BY_EXT: Record<string, TextPreviewKind> = {
  md: 'markdown',
  markdown: 'markdown',
  html: 'html',
  htm: 'html',
  svg: 'svg',
  csv: 'table',
  tsv: 'table',
};

const extensionOf = (path: string) => /\.([^./]+)$/.exec(path)?.[1]?.toLowerCase() ?? '';

/** How a text file is previewed, or null when it shows as code only. */
export const textPreviewKind = (path: string): TextPreviewKind | null =>
  KIND_BY_EXT[extensionOf(path)] ?? null;

export const isPdf = (path: string): boolean => extensionOf(path) === 'pdf';

/**
 * The policy inside a preview frame, on top of its sandbox: styles of the page itself and what is
 * written into it. No script, no request to anywhere, Emberline included.
 */
const PREVIEW_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; media-src data:; form-action 'none'";

/** A longer text shows as code only: drawing it would hold up the page. Markdown takes the most work. */
export const maxPreviewChars = (kind: TextPreviewKind): number => (kind === 'markdown' ? 250_000 : 1_000_000);

/** A heading, or the `#address` of one, in the form GitHub gives heading links. */
export function headingSlug(text: string): string {
  let plain = text;
  if (text.startsWith('#'))
    try {
      plain = decodeURIComponent(text.slice(1));
    } catch {
      plain = text.slice(1);
    }
  return plain
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-');
}

/** Whether a browser can draw the text as an SVG file. Parsing it runs and loads nothing. */
export function isSvgDrawing(source: string): boolean {
  const parsed = new DOMParser().parseFromString(source, 'image/svg+xml');
  return parsed.documentElement?.localName === 'svg' && !parsed.querySelector('parsererror');
}

/**
 * The drawing as a page for a sandboxed frame. It is an `<img>` there, in which a browser runs no
 * script and loads nothing. The frame is what keeps Emberline usable: a small file can take minutes to
 * draw, and Chromium draws a sandboxed frame in a process of its own.
 */
export function svgPreviewDocument(source: string): string {
  // Encoding replaces half a surrogate pair, which encodeURIComponent would throw on.
  const text = new TextDecoder().decode(new TextEncoder().encode(source));
  return (
    `<!doctype html><meta http-equiv="Content-Security-Policy" content="${PREVIEW_CSP}">` +
    '<style>img{position:fixed;inset:16px;width:calc(100% - 32px);height:calc(100% - 32px);object-fit:contain}</style>' +
    `<img alt="" src="data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}">`
  );
}

/** Commas, semicolons (spreadsheets in many languages) or tabs, whichever the first line has most of. */
function separatorOf(source: string, path: string): string {
  if (extensionOf(path) === 'tsv') return '\t';
  const line = (/^[^\r\n]*/.exec(source)?.[0] ?? '').replace(/"[^"]*"/g, '');
  const count = (mark: string) => line.split(mark).length;
  return [',', ';', '\t'].reduce((best, mark) => (count(mark) > count(best) ? mark : best));
}

/** The rows of a CSV or TSV file. A quoted cell may hold separators, line breaks and `""`. */
export function parseTable(source: string, path: string): string[][] {
  const text = source.replace(/^\uFEFF/, '');
  const separator = separatorOf(text, path);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  const endRow = () => {
    row.push(cell);
    cell = '';
    // A blank line is no row.
    if (row.length > 1 || row[0] !== '') rows.push(row);
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === '"' && cell === '') {
      for (i++; i < text.length; i++) {
        if (text[i] !== '"') cell += text[i]!;
        else if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else break;
      }
    } else if (ch === separator) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      endRow();
    } else cell += ch;
  }
  endRow();
  return rows;
}

/** At most this many stylesheets and pictures of one page are read, and this many characters of them kept. */
const MAX_LOCAL_FILES = 40;
const MAX_LOCAL_CHARS = 15_000_000;

/** The workspace path a page at `from` means with `address`, or null when it is not a file beside it. */
export function localPath(address: string, from: string): string | null {
  const base = `http://workspace.invalid/${from.split('/').map(encodeURIComponent).join('/')}`;
  try {
    const url = new URL(address.trim(), base);
    if (url.origin !== 'http://workspace.invalid') return null;
    const path = decodeURIComponent(url.pathname).slice(1);
    return path && path !== from ? path : null;
  } catch {
    return null;
  }
}

export interface LocalFiles {
  /** The text of a workspace file. */
  text: (path: string) => Promise<string>;
  /** A picture of the workspace as a `data:` address. */
  picture: (path: string) => Promise<string>;
}

/** The tags the preview changes. Stops at the next `<`, so odd input costs no more than its length. */
const TAG = /<(link|img|source)(?=[\s/])[^<>]{0,4000}>/gi;

/**
 * Set at the start of a tag, where the first of two attributes with one name counts, whatever the
 * rest of the tag looks like. A link then asks for the new tab the sandbox refuses. A frame has
 * nothing to open: the policy refuses its address too, but a browser connects to it before it asks.
 */
const FIRST_ATTRIBUTE: Record<string, string> = {
  a: 'target="_blank"',
  area: 'target="_blank"',
  iframe: 'srcdoc=""',
  frame: 'src="about:blank"',
  embed: 'src="about:blank"',
  object: 'data="about:blank"',
};
const FIRST_ATTRIBUTE_TAG = /<(a|area|iframe|frame|embed|object)(?=[\s/])/gi;
const inert = (html: string): string =>
  html.replace(FIRST_ATTRIBUTE_TAG, (tag, name: string) => `${tag} ${FIRST_ATTRIBUTE[name.toLowerCase()]}`);

const attributePattern = (name: string) =>
  new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i');
const attribute = (tag: string, name: string): string | null => {
  const found = attributePattern(name).exec(tag);
  return found ? (found[1] ?? found[2] ?? found[3] ?? '').replaceAll('&amp;', '&') : null;
};
const without = (tag: string, name: string): string => tag.replace(attributePattern(name), '');

/**
 * A page as one self-contained document for a sandboxed frame. The preview may load nothing, so the
 * stylesheets and pictures the page has in the workspace are written into it; one that cannot be read
 * stays as it is. This works on the text: only the frame parses the page, because deep nesting alone
 * can keep a browser's parser busy for minutes.
 */
export async function htmlPreviewDocument(source: string, path: string, files: LocalFiles): Promise<string> {
  let kept = 0;
  const keep = (text: string) => {
    if ((kept += text.length) > MAX_LOCAL_CHARS) throw new Error('the page has too much beside it');
    return text;
  };
  let read = 0;
  const local = (address: string | null): string | null => {
    const file = address && read < MAX_LOCAL_FILES ? localPath(address, path) : null;
    if (file) read++;
    return file;
  };

  const change = async (tag: string, name: string): Promise<string> => {
    // The picture falls back to its `<img>`, which is the one written in.
    if (name === 'source') return without(tag, 'srcset');
    if (name === 'img') {
      const file = local(attribute(tag, 'src'));
      if (!file) return tag;
      return files
        .picture(file)
        .then((url) => `<img src="${keep(url)}"${without(without(tag, 'srcset'), 'src').slice(4)}`)
        .catch(() => tag);
    }
    if (!/\bstylesheet\b/i.test(attribute(tag, 'rel') ?? '')) return tag;
    const file = local(attribute(tag, 'href'));
    if (!file) return tag;
    const media = attribute(tag, 'media')?.replaceAll('"', '');
    return files
      .text(file)
      .then(
        (css) =>
          `<style${media ? ` media="${media}"` : ''}>${keep(css).replace(/<\/style/gi, '<\\/style')}</style>`,
      )
      .catch(() => tag);
  };

  const parts: Promise<string>[] = [];
  let from = 0;
  for (const found of source.matchAll(TAG)) {
    const before = inert(source.slice(from, found.index));
    parts.push(change(found[0], found[1]!.toLowerCase()).then((tag) => before + tag));
    from = found.index + found[0].length;
  }

  // First in the page, so the policy holds for all of it. A link leads nowhere: the base asks for a new
  // tab, which the sandbox refuses. One to a part of the page too, because following it would add a
  // step to the history that Back in Emberline goes through.
  const doctype = /<!doctype\s+html/i.test(source.slice(0, 1_000)) ? '<!doctype html>' : '';
  return `${doctype}<meta http-equiv="Content-Security-Policy" content="${PREVIEW_CSP}"><base target="_blank">${(await Promise.all(parts)).join('')}${inert(source.slice(from))}`;
}
