import { createContext, type ReactNode, useContext, useRef, useState } from 'react';
import { Link } from 'wouter';
import { useSelectedInView } from '../../hooks/useSelectedInView';
import './page-frame.css';
import { t } from '../../i18n';

/** Where a view's own `PageHeader` puts its actions while a frame shows the page's title. */
const FrameSlot = createContext<HTMLElement | null | undefined>(undefined);

/** The slot of the frame around this view; undefined without a frame, null until it is mounted. */
export const useFrameSlot = () => useContext(FrameSlot);

export interface PageView {
  id: string;
  label: string;
  href: string;
}

/**
 * A page with several views (Tasks, Code): one title and one row of view links, whatever view is
 * open. The view's `PageHeader` adds its actions beside the title instead of a second title.
 */
export function PageFrame({
  title,
  context,
  actions,
  views,
  activeView,
  children,
}: {
  title: string;
  context?: ReactNode;
  /** The page's own actions, whatever view is open; a view adds its own before them. */
  actions?: ReactNode;
  views: readonly PageView[];
  activeView: string;
  children: ReactNode;
}) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const strip = useRef<HTMLElement>(null);
  useSelectedInView(strip, activeView);
  return (
    <div className="page-frame">
      <header className="page-frame-head">
        <div className="page-frame-title">
          <h1 className="ui-page-title">{title}</h1>
          {context && <span className="muted">{context}</span>}
        </div>
        <div className="page-frame-actions">
          <div ref={setSlot} className="page-frame-slot" />
          {actions}
        </div>
      </header>
      <nav ref={strip} className="page-views" aria-label={t('{title} views', { title })}>
        {views.map((v) => (
          <Link key={v.id} href={v.href} aria-current={v.id === activeView ? 'page' : undefined}>
            {v.label}
          </Link>
        ))}
      </nav>
      <FrameSlot.Provider value={slot}>{children}</FrameSlot.Provider>
    </div>
  );
}
