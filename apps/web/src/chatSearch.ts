/** Finds words in the messages that are on the page, the way they are shown there. */

/** Elements inside a line of text; any other one begins a new line. */
const INLINE = new Set(['A', 'B', 'BR', 'CODE', 'DEL', 'EM', 'I', 'S', 'SPAN', 'STRONG', 'TIME']);
const NO_TALK = '.sr-only, .assistant-message-actions, .assistant-day, svg';

/** One character without its case and accents, so "zarlari" finds "Zarları". It keeps the length of a text. */
const plain = (char: string): string => {
  const base = char.normalize('NFD')[0]!.toLowerCase()[0]!;
  return base === 'ı' ? 'i' : base;
};
export const plainText = (text: string): string => text.split('').map(plain).join('');

const lineOf = (node: Node): Element | null => {
  let element = node.parentElement;
  while (element && INLINE.has(element.tagName)) element = element.parentElement;
  return element;
};

/** Every place of `query` under `root`, from top to bottom. */
export function findInChat(root: Element, query: string): Range[] {
  const wanted = plainText(query.trim());
  if (!wanted) return [];
  const lines: { element: Element | null; nodes: Text[] }[] = [];
  const read = (parent: Element) => {
    for (const node of parent.childNodes) {
      if (node instanceof Text) {
        const element = lineOf(node);
        const line = lines.at(-1);
        if (line && line.element === element) line.nodes.push(node);
        else lines.push({ element, nodes: [node] });
      } else if (node instanceof Element) {
        // What is folded away cannot be shown.
        if (!node.matches(NO_TALK) && node.checkVisibility?.() !== false) read(node);
      }
    }
  };
  read(root);
  return lines.flatMap(({ nodes }) => {
    const text = plainText(nodes.map((node) => node.data).join(''));
    /** The text node at this place of the line, and how far into it. */
    const place = (at: number, end: boolean): [Text, number] => {
      let left = at;
      for (const node of nodes) {
        if (left < node.length || (end && left === node.length)) return [node, left];
        left -= node.length;
      }
      return [nodes.at(-1)!, nodes.at(-1)!.length];
    };
    const found: Range[] = [];
    for (let at = text.indexOf(wanted); at >= 0; at = text.indexOf(wanted, at + wanted.length)) {
      const range = document.createRange();
      range.setStart(...place(at, false));
      range.setEnd(...place(at + wanted.length, true));
      found.push(range);
    }
    return found;
  });
}
