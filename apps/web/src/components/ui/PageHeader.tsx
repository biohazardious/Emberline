import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useFrameSlot } from './PageFrame';
import './page-frame.css';

export interface PageHeaderProps {
  title: ReactNode;
  /** What the page is part of, shown before its title: the project's name. */
  context?: string;
  subtitle?: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  icon?: ReactNode;
  /** The way back, before the title, on a page that no navigation leads out of. */
  back?: ReactNode;
  children?: ReactNode;
  className?: string;
}

export function PageHeader({
  title,
  context,
  subtitle,
  meta,
  actions,
  icon,
  back,
  children,
  className,
}: PageHeaderProps) {
  const slot = useFrameSlot();
  // Inside a PageFrame the page has its title already: only what this view adds is shown.
  if (slot !== undefined) {
    return (
      <>
        {slot &&
          (meta || actions) &&
          createPortal(
            <>
              {meta}
              {actions}
            </>,
            slot,
          )}
        {children && <div className={`ui-page-header${className ? ` ${className}` : ''}`}>{children}</div>}
      </>
    );
  }
  return (
    <header className={`ui-page-header${className ? ` ${className}` : ''}`}>
      <div className="page-bar ui-page-header-bar">
        <div className="ui-page-header-main">
          <div className="ui-page-header-title-row">
            {back}
            {icon && (
              <span className="ui-page-header-icon" aria-hidden="true">
                {icon}
              </span>
            )}
            {context && <span className="page-context">{context}</span>}
            <h1 className="ui-page-title">{title}</h1>
            {meta && <div className="ui-page-meta">{meta}</div>}
          </div>
          {subtitle && <p className="ui-page-subtitle muted">{subtitle}</p>}
        </div>
        {actions && <div className="ui-page-actions">{actions}</div>}
      </div>
      {children}
    </header>
  );
}
