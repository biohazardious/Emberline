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
 * A page with several views (Tasks, Code): one bar with where you are, the links to its views and
 * its actions, whatever view is open. The view's `PageHeader` adds its actions there instead of a
 * second title. A page with a long title of its own (a run) has its views in a row below.
 */
export function PageFrame({
  title,
  context,
  details,
  actions,
  views,
  activeView,
  children,
}: {
  title: string;
  /** What the page is part of, shown before its title: the project's name. */
  context?: string;
  /** The line under a long title; the views then have a row of their own. */
  details?: ReactNode;
  /** The page's own actions, whatever view is open; a view adds its own before them. */
  actions?: ReactNode;
  views: readonly PageView[];
  activeView: string;
  children: ReactNode;
}) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const strip = useRef<HTMLElement>(null);
  useSelectedInView(strip, activeView);
  const stacked = details !== undefined;
  const nav = (
    <nav ref={strip} className="page-views" aria-label={t('{title} views', { title })}>
      {views.map((v) => (
        <Link key={v.id} href={v.href} aria-current={v.id === activeView ? 'page' : undefined}>
          {v.label}
        </Link>
      ))}
    </nav>
  );
  return (
    <div className="page-frame">
      <header className={`page-bar page-frame-head${stacked ? ' page-frame-stacked' : ''}`}>
        <div className="page-frame-title">
          {context && <span className="page-context">{context}</span>}
          <h1 className="ui-page-title">{title}</h1>
          {details}
        </div>
        {!stacked && nav}
        <div className="page-frame-actions">
          <div ref={setSlot} className="page-frame-slot" />
          {actions}
        </div>
      </header>
      {stacked && nav}
      <FrameSlot.Provider value={slot}>{children}</FrameSlot.Provider>
    </div>
  );
}
