import type { Project } from '@emberline/protocol';
import { useQueryClient } from '@tanstack/react-query';
import { Archive } from 'lucide-react';
import { useState } from 'react';
import { api, errorMessage } from '../api';
import { t } from '../i18n';

function useArchive(project: Project) {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const change = async (archived: boolean) => {
    setBusy(true);
    setError(undefined);
    try {
      await api<Project>(`/api/projects/${project.id}/archived`, 'PUT', { archived });
      await client.invalidateQueries({ queryKey: ['api', '/api/projects'] });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const problem = error && (
    <p className="form-error" role="alert">
      {error}
    </p>
  );
  return { busy, change, problem };
}

/** Brings an archived project back; its row or page says which one. */
export function RestoreProject({ project }: { project: Project }) {
  const { busy, change, problem } = useArchive(project);
  return (
    <>
      <button
        type="button"
        className="btn btn-sm"
        aria-label={t('Restore {name}', { name: project.name })}
        disabled={busy}
        onClick={() => void change(false)}
      >
        {busy ? t('Restoring…') : t('Restore')}
      </button>
      {problem}
    </>
  );
}

/** On every page of an archived project: why nothing starts in it, and the way back. */
export function ArchivedNote({ project }: { project: Project }) {
  return (
    <div className="banner banner-info archived-note" role="status">
      <Archive className="icon" aria-hidden />
      <p>{t('This project is archived. Nothing starts in it until you restore it.')}</p>
      <RestoreProject project={project} />
    </div>
  );
}

/** Project settings: puts a finished project away, with everything in it. */
export function ProjectArchiveSection({ project }: { project: Project }) {
  const { busy, change, problem } = useArchive(project);
  // The note above the page has the way back.
  if (project.archivedAt) return null;
  const archive = () => {
    if (window.confirm(t('Archive {name}? You can restore it at any time.', { name: project.name })))
      void change(true);
  };
  return (
    <section className="project-settings-section" aria-labelledby="project-archive-title">
      <div className="project-settings-section-head">
        <h2 id="project-archive-title" className="project-settings-section-title">
          {t('Archive')}
        </h2>
        <button type="button" className="btn btn-sm" disabled={busy} onClick={archive}>
          {busy ? t('Archiving…') : t('Archive project')}
        </button>
      </div>
      <p className="muted">
        {t(
          'For a project you are done with. It leaves the menu and Home, its app stops, and its schedules, issue sync and automatic pulls rest. Its code, tasks and settings stay.',
        )}
      </p>
      {problem}
    </section>
  );
}
