import type { DockerOverview, DockerOwnerKind, Project } from '@emberline/protocol';
import { Container } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SearchInput } from '../components/ui/SearchInput';
import { ViewErrorBanner, ViewLoadingState } from '../components/ErrorBoundary';
import { DockerAlert } from '../components/docker/DockerAlert';
import { DockerEngineBar } from '../components/docker/DockerEngineBar';
import { DockerProjectRow } from '../components/docker/DockerProjectRow';
import '../components/docker/docker-ux.css';
import { HelpHint } from '../components/ui';
import { dockerEngineOffState } from '../dockerEngine';
import {
  type DockerDone,
  dockerEmptyText,
  dockerProjectLabel,
  doneStillCurrent,
  groupDockerProjects,
  ownerSummary,
} from '../dockerPage';
import { useApi } from '../hooks/useApi';
import { fold, t } from '../i18n';

const GROUP_HEADING: Record<DockerOwnerKind, string> = {
  agent: t('Agents'),
  preview: t('Previews'),
  main: t('Main checks'),
  orphan: t('Leftovers'),
};

const GROUP_DETAILS: Record<DockerOwnerKind, string> = {
  agent: t(
    'Isolated compose stacks started inside a run worktree. Stopping keeps volumes; removing deletes containers, volumes and images.',
  ),
  preview: t(
    'Compose preview environments started from Review or the main workspace. Ports inside the preview range are linked on the row.',
  ),
  main: t('Compose services started while running checks on a project main workspace.'),
  orphan: t(
    'Stacks whose run or worktree was already pruned. Automatic cleanup removes up to 10 leftover stacks per pass.',
  ),
};

/** Settings → Docker: every compose stack the engine runs, by who started it. */
export function DockerPage({ projects }: { projects?: Project[] }) {
  const { data, error: loadError, loading, refresh } = useApi<DockerOverview>('/api/docker', 10_000);
  const [query, setQuery] = useState('');
  const names = useMemo(() => new Map((projects ?? []).map((p) => [p.id, p.name])), [projects]);
  const [done, setDone] = useState<DockerDone | null>(null);
  const statusLine = useRef<HTMLParagraphElement>(null);

  const clearDone = useCallback(() => setDone(null), []);
  // Set after the refetch, so the line shows (and takes focus) once the list no longer has the project.
  const onDone = useCallback(
    async (next: DockerDone) => {
      await refresh();
      setDone(next);
    },
    [refresh],
  );
  // The card that had focus is gone after a Stop or Remove: focus moves to the line saying what happened.
  useEffect(() => {
    if (done) statusLine.current?.focus();
  }, [done]);
  // Once that project is listed again (something started it anew), the line no longer holds.
  useEffect(() => {
    if (done && data && !doneStillCurrent(done, data.projects)) setDone(null);
  }, [data, done]);

  const shown = useMemo(() => data?.projects ?? [], [data]);
  const filteredProjects = useMemo(() => {
    const terms = fold(query.trim()).split(/\s+/).filter(Boolean);
    if (terms.length === 0) return shown;
    return shown.filter((p) => {
      const owner = ownerSummary(p.owner);
      const haystack = fold(
        [
          p.name,
          p.status,
          owner.prefix,
          owner.text ?? '',
          owner.detail ?? '',
          dockerProjectLabel(p.projectId, names) ?? '',
          ...p.containers.map((c) => `${c.name} ${c.service} ${c.image} ${c.state}`),
        ].join(' '),
      );
      return terms.every((term) => haystack.includes(term));
    });
  }, [shown, query, names]);
  const groups = groupDockerProjects(filteredProjects);
  const enabled = data?.engine.enabled ?? false;

  return (
    <div className="docker-ux-page">
      {loadError !== undefined && (
        <ViewErrorBanner label={t('Could not load Docker status')} error={loadError} onRetry={refresh} />
      )}
      {loading && !data && !loadError && <ViewLoadingState label={t('Loading Docker engine status…')} />}

      {data && !enabled && (
        <div className="docker-ux-empty">
          <Container className="icon" aria-hidden="true" />
          <p>
            <strong>{dockerEngineOffState(data.engine).title}</strong>
          </p>
          <p className="muted small">{dockerEngineOffState(data.engine).text}</p>
        </div>
      )}

      {data && enabled && (
        <>
          <DockerEngineBar data={data} onStart={clearDone} onCleaned={refresh} />

          {done && doneStillCurrent(done, data.projects) && (
            <p ref={statusLine} className="docker-ux-done" role="status" tabIndex={-1}>
              {done.text}
            </p>
          )}
          {data.projectsError && (
            <DockerAlert
              error={t('Projects could not be listed: {projectsError}', {
                projectsError: data.projectsError,
              })}
            />
          )}
          {data.containersError && (
            <DockerAlert
              error={t('Containers could not be listed: {containersError}', {
                containersError: data.containersError,
              })}
            />
          )}

          {(shown.length > 1 || query.trim() !== '') && (
            <div className="board-filter" role="search" aria-label={t('Filter Docker compose projects')}>
              <SearchInput
                id="docker-search"
                className="board-search"
                ariaLabel={t('Filter compose projects')}
                placeholder={t('Filter by stack, service, image, or ticket…')}
                value={query}
                onChange={setQuery}
              />
              {query.trim() !== '' && (
                <div className="board-filter-status">
                  <span className="muted small mono">
                    {t('{count} of {count2}', { count: filteredProjects.length, count2: shown.length })}
                  </span>
                  <button type="button" className="btn btn-xs btn-ghost" onClick={() => setQuery('')}>
                    {t('Clear')}
                  </button>
                </div>
              )}
            </div>
          )}

          {groups.length === 0 && query.trim() !== '' && shown.length > 0 && (
            <div className="empty">
              <p>{t('No compose projects match your filter.')}</p>
              <button type="button" className="btn btn-sm" onClick={() => setQuery('')}>
                {t('Clear filter')}
              </button>
            </div>
          )}

          {groups.length === 0 && query.trim() === '' && dockerEmptyText(data) && (
            <p className="muted">{dockerEmptyText(data)}</p>
          )}

          {groups.map((group) => {
            const heading = GROUP_HEADING[group.kind];
            return (
              <section key={group.kind} className="docker-ux-group" aria-label={group.label}>
                <div className="docker-ux-group-bar">
                  <h2 className="docker-ux-group-title">
                    {heading} <span className="muted mono">{group.projects.length}</span>
                  </h2>
                  <p className="docker-ux-group-hint">{group.hint}</p>
                  <HelpHint topic={heading}>{GROUP_DETAILS[group.kind]}</HelpHint>
                </div>
                <ul className="docker-ux-projects">
                  {group.projects.map((p) => (
                    <DockerProjectRow
                      key={p.name}
                      project={p}
                      projectLabel={dockerProjectLabel(p.projectId, names)}
                      onStart={clearDone}
                      onDone={onDone}
                    />
                  ))}
                </ul>
              </section>
            );
          })}
        </>
      )}
    </div>
  );
}
