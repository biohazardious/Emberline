import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

/** What a page or a card shows while it has nothing to list: what goes here, and one way to begin. */
export function EmptyState({
  icon: Icon,
  title,
  children,
  action,
}: {
  icon: LucideIcon;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="ui-empty">
      <span className="ui-empty-icon" aria-hidden="true">
        <Icon className="icon" />
      </span>
      <p className="ui-empty-title">{title}</p>
      {children && <p className="muted">{children}</p>}
      {action && <div className="actions">{action}</div>}
    </div>
  );
}
