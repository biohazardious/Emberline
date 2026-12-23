/**
 * Markdown an agent wrote, as a tree to render. The text is untrusted: HTML stays text, pictures
 * become links and are never loaded, and only http, https and mailto addresses are links. Every
 * search looks a bounded way ahead, so odd input costs no more than its length.
 */

export type Inline =
  | { type: 'text'; text: string }
  | { type: 'code'; text: string }
  | { type: 'strong' | 'em' | 'del'; children: Inline[] }
  | { type: 'link'; href: string; children: Inline[] }
  /** An address without a scheme: a file beside the text, or a heading in it. Never put it in an `href`. */
  | { type: 'local'; address: string; children: Inline[] }
  | { type: 'break' };

export type Block =
  | { type: 'heading'; level: number; children: Inline[] }
  | { type: 'paragraph'; children: Inline[] }
  | { type: 'code'; language: string; text: string }
  | { type: 'quote'; children: Block[] }
  | { type: 'list'; ordered: boolean; start: number; items: Block[][] }
  /** A row can be shorter than the head: filling it here would let a small file grow without bound. */
  | { type: 'table'; head: Inline[][]; rows: Inline[][][] }
  | { type: 'rule' };

const MAX_DEPTH = 6;
/** How far a closing mark may be from its opening one. */
const REACH = 2_000;

const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([\w+#.-]*)/;
const HEADING = /^ {0,3}(#{1,6})\s+(.*)$/;
/** The line under a title that makes it one. Dashes stay a rule, which agents put right below text. */
const UNDERLINE = /^ {0,3}=+ *$/;
const RULE = /^ {0,3}(?:(?:- ?){3,}|(?:\* ?){3,}|(?:_ ?){3,})$/;
const ITEM = /^( *)([-*+]|\d{1,9}[.)])( +|$)(.*)$/;
const QUOTE = /^ {0,3}> ?/;
const WORD = /[\p{L}\p{N}]/u;

/** The address when it may be a link, else null. */
export function safeHref(raw: string): string | null {
  const url = raw.trim();
  return /^(https?:\/\/|mailto:)[^\s<>"'`]+$/i.test(url) ? url : null;
}

/** The address when it can only mean a place in the project the text belongs to, else null. */
function localAddress(raw: string): string | null {
  const address = raw.trim();
  return /^(?![a-z][\w+.-]*:|\/\/)[^\s<>"'`\\]+$/i.test(address) ? address : null;
}

const indentOf = (line: string) => line.length - line.trimStart().length;
const cellsOf = (line: string): string[] =>
  line
    .trim()
    .replace(/^\||\|$/g, '')
    .split(/(?<!\\)\|/)
    .map((c) => c.trim().replaceAll('\\|', '|'));
const isTableRule = (line: string | undefined): boolean =>
  line !== undefined && line.includes('-') && cellsOf(line).every((c) => /^:?-+:?$/.test(c));

export function parseMarkdown(source: string): Block[] {
  return blocks(source.replace(/\r\n?/g, '\n').replaceAll('\t', '    ').split('\n'), 0);
}

function blocks(lines: string[], depth: number): Block[] {
  const out: Block[] = [];
  let paragraph: string[] = [];
  const flush = () => {
    if (paragraph.length > 0)
      out.push({
        type: 'paragraph',
        children: inline(
          paragraph
            .map((l) => l.trimStart())
            .join('\n')
            .trimEnd(),
        ),
      });
    paragraph = [];
  };
  const nested = (inner: string[]): Block[] =>
    depth < MAX_DEPTH
      ? blocks(inner, depth + 1)
      : [{ type: 'paragraph', children: [{ type: 'text', text: inner.join('\n') }] }];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (!line.trim()) {
      flush();
      continue;
    }
    const fence = FENCE.exec(line);
    if (fence) {
      flush();
      const close = fence[1]!;
      const indent = indentOf(line);
      const body: string[] = [];
      for (i++; i < lines.length; i++) {
        const t = lines[i]!.trim();
        if (t.startsWith(close) && t === close[0]!.repeat(t.length)) break;
        body.push(lines[i]!.slice(Math.min(indent, indentOf(lines[i]!))));
      }
      out.push({ type: 'code', language: fence[2]!, text: body.join('\n') });
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      flush();
      out.push({
        type: 'heading',
        level: heading[1]!.length,
        children: inline(heading[2]!.trimEnd().replace(/ #+$/, '')),
      });
      continue;
    }
    if (paragraph.length > 0 && UNDERLINE.test(line)) {
      flush();
      const title = out.pop();
      if (title?.type === 'paragraph') out.push({ type: 'heading', level: 1, children: title.children });
      continue;
    }
    if (RULE.test(line)) {
      flush();
      out.push({ type: 'rule' });
      continue;
    }
    if (QUOTE.test(line)) {
      flush();
      const inner: string[] = [];
      for (; i < lines.length && QUOTE.test(lines[i]!); i++) inner.push(lines[i]!.replace(QUOTE, ''));
      i--;
      out.push({ type: 'quote', children: nested(inner) });
      continue;
    }
    const item = ITEM.exec(line);
    // A number in the middle of a sentence that wrapped is not a list.
    if (item && (paragraph.length === 0 || !/^\d/.test(item[2]!) || /^1[.)]/.test(item[2]!))) {
      flush();
      const list = listAt(lines, i, item, nested);
      out.push(list.block);
      i = list.last;
      continue;
    }
    if (paragraph.length === 0 && line.includes('|') && isTableRule(lines[i + 1])) {
      const head = cellsOf(line);
      const rows: Inline[][][] = [];
      for (i += 2; i < lines.length && lines[i]!.includes('|'); i++) {
        const cells = cellsOf(lines[i]!).slice(0, head.length);
        rows.push(cells.map((c) => inline(c)));
      }
      i--;
      out.push({ type: 'table', head: head.map((c) => inline(c)), rows });
      continue;
    }
    paragraph.push(line);
  }
  flush();
  return out;
}

function listAt(
  lines: string[],
  from: number,
  first: RegExpExecArray,
  nested: (inner: string[]) => Block[],
): { block: Block; last: number } {
  const base = first[1]!.length;
  const ordered = /\d/.test(first[2]!);
  const items: string[][] = [];
  let content = 0;
  let last = from;
  for (let i = from; i < lines.length; i++) {
    const line = lines[i]!;
    if (!line.trim()) {
      // A blank line ends the list unless more of it follows.
      const next = lines[i + 1];
      if (!next?.trim() || (indentOf(next) < content && !sameList(next, base, ordered))) break;
      items.at(-1)?.push('');
      continue;
    }
    const item = ITEM.exec(line);
    if (item && item[1]!.length < base + 2 && sameList(line, base, ordered)) {
      content = item[1]!.length + item[2]!.length + 1;
      items.push([item[4]!]);
    } else if (indentOf(line) > base) {
      items.at(-1)!.push(line.slice(Math.min(content, indentOf(line))));
    } else if (
      item ||
      lines[i - 1]?.trim() === '' ||
      FENCE.test(line) ||
      HEADING.test(line) ||
      QUOTE.test(line)
    ) {
      break;
    } else items.at(-1)!.push(line);
    last = i;
  }
  return {
    block: {
      type: 'list',
      ordered,
      start: ordered ? Number.parseInt(first[2]!, 10) : 1,
      items: items.map(nested),
    },
    last,
  };
}

function sameList(line: string, base: number, ordered: boolean): boolean {
  const item = ITEM.exec(line);
  return item !== null && Math.abs(item[1]!.length - base) < 2 && /\d/.test(item[2]!) === ordered;
}

const MARKS: [mark: string, type: 'strong' | 'em' | 'del'][] = [
  ['**', 'strong'],
  ['__', 'strong'],
  ['~~', 'del'],
  ['*', 'em'],
  ['_', 'em'],
];

export function inline(source: string, depth = 0): Inline[] {
  const out: Inline[] = [];
  let plain = '';
  const flush = () => {
    if (plain) out.push({ type: 'text', text: plain });
    plain = '';
  };
  const add = (node: Inline) => {
    flush();
    out.push(node);
  };

  for (let i = 0; i < source.length;) {
    const ch = source[i]!;
    if (ch === '\\' && /[\\`*_{}[\]()#+\-.!|~<>]/.test(source[i + 1] ?? '')) {
      plain += source[i + 1]!;
      i += 2;
      continue;
    }
    if (ch === '\n') {
      if (plain.endsWith('  ')) {
        plain = plain.trimEnd();
        add({ type: 'break' });
      } else plain += '\n';
      i++;
      continue;
    }
    if (ch === '`') {
      const ticks = /^`+/.exec(source.slice(i, i + 20))![0];
      const rest = source.slice(i + ticks.length, i + REACH);
      const end = closingTicks(rest, ticks.length);
      if (end >= 0) {
        const code = rest.slice(0, end);
        add({ type: 'code', text: code.trim() && /^ .* $/s.test(code) ? code.slice(1, -1) : code });
        i += ticks.length * 2 + end;
      } else {
        plain += ticks;
        i += ticks.length;
      }
      continue;
    }
    if (ch === '[' || (ch === '!' && source[i + 1] === '[')) {
      const link = depth < MAX_DEPTH ? linkAt(source, ch === '!' ? i + 1 : i) : null;
      if (link) {
        const children: Inline[] =
          ch === '!' ? [{ type: 'text', text: link.label || link.to }] : inline(link.label, depth + 1);
        add(
          link.local
            ? { type: 'local', address: link.to, children }
            : { type: 'link', href: link.to, children },
        );
        i = link.end;
        continue;
      }
    }
    if (ch === 'h' && !WORD.test(source[i - 1] ?? ' ')) {
      const url = /^https?:\/\/[^\s<>"'`)\]*]+/
        .exec(source.slice(i, i + REACH))?.[0]
        .replace(/[.,;:!?]+$/, '');
      if (url) {
        add({ type: 'link', href: url, children: [{ type: 'text', text: url }] });
        i += url.length;
        continue;
      }
    }
    if (ch === '*' || ch === '_' || ch === '~') {
      const found = depth < MAX_DEPTH ? markAt(source, i) : null;
      if (found) {
        add({ type: found.type, children: inline(found.text, depth + 1) });
        i = found.end;
        continue;
      }
    }
    plain += ch;
    i++;
  }
  flush();
  return out;
}

/** Where a run of exactly `count` backticks starts. */
function closingTicks(text: string, count: number): number {
  for (const run of text.matchAll(/`+/g)) if (run[0].length === count) return run.index;
  return -1;
}

function linkAt(
  source: string,
  open: number,
): { label: string; to: string; local: boolean; end: number } | null {
  const ahead = source.slice(open + 1, open + REACH);
  const middle = ahead.indexOf('](');
  if (middle < 0) return null;
  const close = ahead.indexOf(')', middle);
  if (close < 0) return null;
  const address = ahead.slice(middle + 2, close).replace(/(?<!\s)\s+"[^"]*"$/, '');
  const href = safeHref(address);
  const to = href ?? localAddress(address);
  const label = ahead.slice(0, middle);
  return to && !label.includes('[') ? { label, to, local: !href, end: open + close + 2 } : null;
}

function markAt(
  source: string,
  i: number,
): { type: 'strong' | 'em' | 'del'; text: string; end: number } | null {
  for (const [mark, type] of MARKS) {
    if (!source.startsWith(mark, i)) continue;
    const start = i + mark.length;
    if (!source[start]?.trim()) return null;
    // snake_case is a name, not emphasis.
    if (mark[0] === '_' && WORD.test(source[i - 1] ?? ' ')) return null;
    const ahead = source.slice(start, start + REACH);
    for (
      let at = ahead.indexOf(mark, 1), tries = 0;
      at > 0 && tries < 20;
      at = ahead.indexOf(mark, at + 1), tries++
    ) {
      const after = ahead[at + mark.length] ?? ' ';
      if (!ahead[at - 1]!.trim() || (mark[0] === '_' && WORD.test(after))) continue;
      if (mark.length === 1 && (after === mark || ahead[at - 1] === mark)) continue;
      return { type, text: ahead.slice(0, at), end: start + at + mark.length };
    }
    return null;
  }
  return null;
}
