import type { Project, ProjectUsageResponse, ScheduledJob } from '@emberline/protocol';
import { ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'wouter';
import { overlayState } from '../hooks/navigation';
import { useUnsaved } from '../keptDrafts';
import { useApi } from '../hooks/useApi';
import {
  PROJECT_SETTINGS_SECTIONS,
  projectSettingsPath,
  type ProjectSettingsTab,
} from '../projectSettingsSections';
import { BudgetPanel } from './BudgetPanel';
import { ContainerPreviewBox } from './ContainerPreviewBox';
import { ComposeValuesSection } from './projectSettings/ComposeValuesSection';
import './project-settings-ux.css';
import { DockerAccessSection } from './projectSettings/DockerAccessSection';
import { LocalOnlySection } from './projectSettings/LocalOnlySection';
import { AnalysisSettingsSection } from './projectSettings/AnalysisSettingsSection';
import { PrFeedbackSection } from './projectSettings/PrFeedbackSection';
import { ProjectArchiveSection } from './ProjectArchive';
import { ProjectDangerSection } from './projectSettings/ProjectDangerSection';
import { GateRadios, ProjectGatesSection } from './projectSettings/ProjectGatesSection';
import { ProjectSdkVersionsSection } from './projectSettings/ProjectSdkVersionsSection';
import { ProjectSkillsSection } from './projectSettings/ProjectSkillsSection';
import { ProjectSummarySection } from './projectSettings/ProjectSummarySection';
import { TestAccountsSection } from './projectSettings/TestAccountsSection';
import { MuteSection } from './projectSettings/MuteSection';
import { LimitsSection } from './projectSettings/LimitsSection';
import { TokenLimitSection } from './projectSettings/TokenLimitSection';
import { WorktreeConfigBanner, WorktreeConfigSection } from './projectSettings/WorktreeConfigSection';
import { RepositoryPanel } from './RepositoryPanel';
import { ProjectAgentsSection } from './projectSettings/ProjectAgentsSection';
import { ProjectCostSection } from './projectSettings/ProjectCostSection';
import { ScheduledJobsPanel } from './ScheduledJobsPanel';
import './settings/settings-page.css';
import { t } from '../i18n';

export { GateRadios, WorktreeConfigBanner };

/** So that Back returns from a section to the list of them. */
const OPENED = overlayState('tab');

/** What the list says under a section on a phone: its state where it has one, else what is in it. */
function useHints(projectId: string): Partial<Record<ProjectSettingsTab, string>> {
  const jobs = useApi<ScheduledJob[]>('/api/cron', 30_000).data;
  const usage = useApi<ProjectUsageResponse>(`/api/projects/${projectId}/usage?days=7`, 30_000).data;
  const on = Array.isArray(jobs) ? jobs.filter((j) => j.projectId === projectId && j.enabled).length : 0;
  const tasks = Array.isArray(usage?.days) ? usage.days.reduce((sum, day) => sum + day.runs, 0) : 0;
  return {
    ...(on > 0 ? { schedules: t('{count} on', { count: on }) } : {}),
    ...(tasks > 0
      ? {
          usage:
            tasks === 1
              ? t('{count} run in the last 7 days', { count: tasks })
              : t('{count} runs in the last 7 days', { count: tasks }),
        }
      : {}),
  };
}

/** The sections of a project's settings. On a phone they are the page, and a section opens over them. */
export function ProjectSettingsNav({ projectId, active }: { projectId: string; active: ProjectSettingsTab }) {
  const hints = useHints(projectId);
  const unsaved = useUnsaved(`project/${projectId}/`);
  return (
    <nav className="settings-nav" aria-label={t('Project settings')}>
      <ul>
        {PROJECT_SETTINGS_SECTIONS.map(({ id, label, hint }) => (
          <li key={id} className={id === 'remove' ? 'settings-nav-danger' : undefined}>
            <Link
              href={projectSettingsPath(projectId, id)}
              state={OPENED}
              aria-current={active === id ? 'page' : undefined}
            >
              <span className="settings-nav-label">
                {label}
                {hint && <span className="muted settings-nav-hint">{hints[id] ?? hint}</span>}
              </span>
              {unsaved.includes(id) && <span className="settings-nav-unsaved">{t('Not saved')}</span>}
              <ChevronRight className="icon settings-nav-go" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

const SECTIONS: Record<ProjectSettingsTab, (project: Project) => ReactNode> = {
  repository: (project) => (
    <>
      <RepositoryPanel project={project} />
      <PrFeedbackSection project={project} />
    </>
  ),
  checks: (project) => (
    <>
      <ProjectGatesSection project={project} />
      <ProjectSdkVersionsSection project={project} />
      <WorktreeConfigSection project={project} />
    </>
  ),
  agents: (project) => (
    <>
      <ProjectSummarySection project={project} />
      <ProjectSkillsSection project={project} />
      <ProjectAgentsSection project={project} />
      <LocalOnlySection project={project} />
      <DockerAccessSection project={project} />
      <MuteSection project={project} />
    </>
  ),
  preview: (project) => (
    <>
      <ContainerPreviewBox project={project} />
      <ComposeValuesSection project={project} />
      <TestAccountsSection project={project} />
    </>
  ),
  schedules: (project) => <ScheduledJobsPanel projects={[project]} />,
  analysis: (project) => <AnalysisSettingsSection project={project} />,
  usage: (project) => (
    <>
      <BudgetPanel project={project} />
      <LimitsSection project={project} />
      <TokenLimitSection project={project} />
      <ProjectCostSection project={project} />
    </>
  ),
  remove: (project) => (
    <>
      <ProjectArchiveSection project={project} />
      <ProjectDangerSection project={project} />
    </>
  ),
};

/** One section of a project's settings. */
export function ProjectSettingsPanel({ project, tab }: { project: Project; tab: ProjectSettingsTab }) {
  return (
    <div
      key={`${project.id} ${tab}`}
      className="project-settings-stack settings-content"
      role="region"
      aria-label={PROJECT_SETTINGS_SECTIONS.find((s) => s.id === tab)!.label}
      data-section={tab}
    >
      {SECTIONS[tab](project)}
    </div>
  );
}
