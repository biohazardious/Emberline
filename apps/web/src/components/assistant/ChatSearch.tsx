import type { AssistantMessage } from '@emberline/protocol';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { findInChat } from '../../chatSearch';
import { t } from '../../i18n';
import { SearchInput } from '../ui/SearchInput';

const FOUND = 'chat-found';
const NOW = 'chat-found-now';
const canMark = () => typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight !== 'undefined';

/** Marks the places, or outlines the message in a browser that cannot mark text. */
function mark(places: readonly Range[], now: Range | undefined): () => void {
  if (!canMark()) {
    const message = now?.startContainer.parentElement?.closest('.assistant-message');
    message?.setAttribute('data-found', '');
    return () => message?.removeAttribute('data-found');
  }
  CSS.highlights.set(FOUND, new Highlight(...places));
  const one = new Highlight(...(now ? [now] : []));
  one.priority = 1;
  CSS.highlights.set(NOW, one);
  return () => {
    CSS.highlights.delete(FOUND);
    CSS.highlights.delete(NOW);
  };
}

/** Searches the open chat. It begins at the newest place and goes up from there. */
export function ChatSearch({
  log,
  messages,
  onClose,
}: {
  log: RefObject<HTMLElement | null>;
  messages: readonly AssistantMessage[] | undefined;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  /** How many places above the newest one. */
  const [up, setUp] = useState(0);
  const [count, setCount] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const shown = useRef('');

  useEffect(() => root.current?.querySelector('input')?.focus(), []);
  useLayoutEffect(() => {
    const box = log.current;
    if (!box) return;
    const places = findInChat(box, query);
    const now = places.at(-1 - Math.min(up, places.length - 1));
    setCount(places.length);
    const key = `${up} ${query}`;
    // Only for a new search or step: a message that comes in does not move what the person reads.
    if (now && shown.current !== key) {
      const at = now.getBoundingClientRect();
      const { top, height } = box.getBoundingClientRect();
      box.scrollTop += at.top - top - height / 2;
    }
    shown.current = key;
    return mark(places, now);
  }, [log, messages, query, up]);

  const step = (by: number) => {
    if (count > 0) setUp((Math.min(up, count - 1) + by + count) % count);
  };
  const place = count - Math.min(up, count - 1);
  return (
    <div
      ref={root}
      className="assistant-search"
      role="search"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        } else if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
          e.preventDefault();
          step(e.shiftKey ? -1 : 1);
        }
      }}
    >
      <SearchInput
        value={query}
        onChange={(next) => {
          setQuery(next);
          setUp(0);
        }}
        placeholder={t('Search this chat')}
        ariaLabel={t('Search this chat')}
      />
      <span className="assistant-search-count muted small" role="status">
        {!query.trim() ? '' : count === 0 ? t('Nothing found') : t('{place} of {count}', { place, count })}
      </span>
      <button
        type="button"
        className="icon-btn"
        aria-label={t('Older match')}
        disabled={count < 2}
        onClick={() => step(1)}
      >
        <ChevronUp className="icon" aria-hidden />
      </button>
      <button
        type="button"
        className="icon-btn"
        aria-label={t('Newer match')}
        disabled={count < 2}
        onClick={() => step(-1)}
      >
        <ChevronDown className="icon" aria-hidden />
      </button>
      <button type="button" className="icon-btn" aria-label={t('Close search')} onClick={onClose}>
        <X className="icon" aria-hidden />
      </button>
    </div>
  );
}
