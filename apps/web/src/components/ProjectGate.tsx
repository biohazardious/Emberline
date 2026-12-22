import type { Project } from '@emberline/protocol';
import { type ReactNode, useEffect, useState } from 'react';
import { Link } from 'wouter';
import { t } from '../i18n';

interface Props {
  id: string;
  projects: readonly Project[] | undefined;
  refresh: () => Promise<void>;
  children: ReactNode;
}

/** A project's page, or that the project is gone: an old address, or one deleted on another device. */
export function ProjectGate({ id, projects, refresh, children }: Props) {
  const missing = projects !== undefined && !projects.some((p) => p.id === id);
  // One that was only just made is not in the list yet, so the list is read again before saying so.
  const [checked, setChecked] = useState<string>();
  useEffect(() => {
    if (!missing) return;
    let current = true;
    void refresh().then(() => current && setChecked(id));
    return () => {
      current = false;
    };
  }, [missing, id, refresh]);
  if (!missing || checked !== id) return children;
  return (
    <div className="empty">
      <p>{t('This project does not exist any more.')}</p>
      <Link href="/projects">{t('Go to Projects')}</Link>
    </div>
  );
}
