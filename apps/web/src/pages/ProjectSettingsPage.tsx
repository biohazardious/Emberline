import type { Project } from '@emberline/protocol';
import { ArrowLeft } from 'lucide-react';
import { useLayoutEffect, useRef } from 'react';
import { Link, useSearch } from 'wouter';
import { ViewErrorBanner, ViewLoadingState } from '../components/ErrorBoundary';
import { ProjectSettingsNav, ProjectSettingsPanel } from '../components/ProjectSettingsPanel';
import '../components/project-settings-ux.css';
import { PageHeader } from '../components/ui/PageHeader';
import { SETTINGS_NARROW, useMediaQuery } from '../hooks/mediaQuery';
import { useOverlayParam } from '../hooks/navigation';
import { useScrollTurns } from '../hooks/scrollTurns';
import { TOLD_MS, useApi } from '../hooks/useApi';
import { SavedNotice } from '../savedNotice';
import { t } from '../i18n';
import { PROJECT_SETTINGS_SECTIONS, projectSettingsTab } from '../projectSettingsSections';

export function ProjectSettingsPage({ projectId }: { projectId: string }) {
  const projects = useApi<Project[]>('/api/projects', TOLD_MS);
  const project = projects.data?.find((p) => p.id === projectId);
  const [, , closeSection] = useOverlayParam('tab');
  const opened = projectSettingsTab(useSearch());
  const active = opened ?? 'repository';
  // On a phone the list of sections and an open section take turns.
  const narrow = useMediaQuery(SETTINGS_NARROW);
  const sectionPage = narrow && opened !== null;
  const pageRef = useScrollTurns(sectionPage);
  // Beside the list another section starts at its top.
  const shown = useRef(active);
  useLayoutEffect(() => {
    if (shown.current === active) return;
    shown.current = active;
    const scroller = pageRef.current?.closest('.content');
    if (scroller && !narrow) scroller.scrollTop = 0;
  }, [active, narrow, pageRef]);

  const label = PROJECT_SETTINGS_SECTIONS.find((s) => s.id === active)!.label;
  return (
    <div
      ref={pageRef}
      className="project-settings-page settings-page"
      data-open={opened !== null}
      data-section={active}
    >
      <div className="settings-head">
        {sectionPage && project && (
          <button
            type="button"
            className="btn btn-sm btn-ghost turn-back"
            onClick={() => closeSection(['view', 'edit'])}
          >
            <ArrowLeft className="icon" aria-hidden />
            {t('{name} settings', { name: project.name })}
          </button>
        )}
        <PageHeader
          title={sectionPage ? label : t('Project settings')}
          context={sectionPage ? undefined : project?.name}
        />
      </div>
      {Boolean(projects.error && !projects.data) && (
        <ViewErrorBanner
          label={t('Could not load project settings')}
          error={projects.error}
          onRetry={projects.refresh}
        />
      )}
      {projects.loading && !projects.data && !projects.error ? (
        <ViewLoadingState label={t('Loading project settings…')} />
      ) : project ? (
        <div className="settings-layout">
          <ProjectSettingsNav projectId={project.id} active={active} />
          <SavedNotice />
          <ProjectSettingsPanel project={project} tab={active} />
        </div>
      ) : !projects.error ? (
        <div className="empty">
          <p>{t('No such project.')}</p>
          <Link href="/projects" className="btn btn-sm">
            {t('See all projects')}
          </Link>
        </div>
      ) : null}
    </div>
  );
}
