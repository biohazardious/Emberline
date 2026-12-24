import { t } from './i18n';

/** Monaco's texts on the bar over folded lines, which it has in English only. */
const foldedText = (text: string): string => {
  const count = /^(\d+) hidden lines$/.exec(text)?.[1];
  if (count !== undefined) return t('{count} hidden lines', { count });
  switch (text) {
    case 'Click or drag to show more above':
      return t('Click or drag to show more above');
    case 'Click or drag to show more below':
      return t('Click or drag to show more below');
    case 'Show Unchanged Region':
      return t('Show unchanged lines');
    case 'Double click to unfold':
      return t('Double click to unfold');
    default:
      return text;
  }
};

/** Keeps the bars over folded lines under `root` in the interface's language; returns the stop. */
export function translateFoldedLines(root: HTMLElement): () => void {
  const translate = () => {
    for (const bar of root.querySelectorAll('.diff-hidden-lines, .diff-hidden-lines-compact')) {
      for (const el of bar.querySelectorAll<HTMLElement>('[title]')) {
        const title = foldedText(el.title);
        if (title !== el.title) el.title = title;
      }
      for (const el of bar.querySelectorAll('span')) {
        if (el.childElementCount > 0) continue;
        const text = foldedText(el.textContent ?? '');
        if (text !== el.textContent) el.textContent = text;
      }
    }
  };
  translate();
  const observer = new MutationObserver(translate);
  observer.observe(root, { childList: true, subtree: true });
  return () => observer.disconnect();
}
