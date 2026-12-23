import type { Project } from '@emberline/protocol';
import { BudgetPanel } from './BudgetPanel';
import { ContainerPreviewBox } from './ContainerPreviewBox';
import './project-settings-ux.css';
import { LocalOnlySection } from './projectSettings/LocalOnlySection';
import { PrFeedbackSection } from './projectSettings/PrFeedbackSection';
import { ProjectDangerSection } from './projectSettings/ProjectDangerSection';
import { GateRadios, ProjectGatesSection } from './projectSettings/ProjectGatesSection';
import { ProjectSummarySection } from './projectSettings/ProjectSummarySection';
import { TestAccountsSection } from './projectSettings/TestAccountsSection';
import { TokenLimitSection } from './projectSettings/TokenLimitSection';
import { WorktreeConfigBanner, WorktreeConfigSection } from './projectSettings/WorktreeConfigSection';
import { RepositoryPanel } from './RepositoryPanel';
import { ScheduledJobsPanel } from './ScheduledJobsPanel';
import { t } from '../i18n';

export { GateRadios, WorktreeConfigBanner };

/** Per-project settings: how its code is kept, checked and run, its scheduled jobs and its budget. */
export function ProjectSettingsPanel({ project }: { project: Project }) {
  return (
    <div className="project-settings-stack" aria-label={t('Project settings')}>
      <RepositoryPanel project={project} />
      <ProjectGatesSection project={project} />
      <ProjectSummarySection key={project.id} project={project} />
      <TokenLimitSection key={`limit-${project.id}`} project={project} />
      <PrFeedbackSection key={`pr-${project.id}`} project={project} />
      <LocalOnlySection project={project} />
      <WorktreeConfigSection project={project} />
      <ContainerPreviewBox project={project} />
      <TestAccountsSection key={`accounts-${project.id}`} project={project} />
      <ScheduledJobsPanel projects={[project]} />
      <BudgetPanel project={project} />
      <ProjectDangerSection project={project} />
    </div>
  );
}
