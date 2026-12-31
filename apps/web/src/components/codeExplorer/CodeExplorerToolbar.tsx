import type { Project, Run } from '@emberline/protocol';
import { statusName } from '../../runStatus';
import { FileCode2, Package } from 'lucide-react';
import { ViewErrorBanner } from '../ErrorBoundary';
import { SectionState } from '../SectionState';
import { HelpHint } from '../ui/HelpHint';
import { MoreMenu, type MoreMenuItem } from '../ui/MoreMenu';
import { PageHeader } from '../ui/PageHeader';
import { Select } from '../ui/Select';
import { t, tx } from '../../i18n';

export function CodeExplorerToolbar({
  projectId,
  project,
  projectLoading,
  projectError,
  onRetryProject,
  workspacePath,
  targetId,
  onChangeTargetId,
  projectRuns,
  fileListError,
  hasFileListData,
  onRetryFileList,
  error,
  statusMessage,
}: {
  projectId: string;
  project: Project | undefined;
  projectLoading?: boolean;
  projectError?: unknown;
  onRetryProject?: () => void | Promise<void>;
  workspacePath: string | undefined;
  targetId: string;
  onChangeTargetId: (next: string) => void;
  projectRuns: Run[];
  fileListError?: unknown;
  hasFileListData: boolean;
  onRetryFileList?: () => void | Promise<void>;
  error: string | null;
  statusMessage: string | null;
}) {
  if (!project && (projectLoading || projectError !== undefined)) {
    return (
      <SectionState
        loading={projectLoading}
        error={projectError}
        onRetry={onRetryProject}
        loadingText={t('Loading workspace metadata…')}
        errorPrefix={t('Could not load project workspace')}
      />
    );
  }

  const menuItems: MoreMenuItem[] = [
    {
      id: 'download-archive',
      label: t('Download archive'),
      description: t('The files of the version chosen here, as .tar.gz'),
      icon: <Package className="icon" aria-hidden />,
      href: `/api/projects/${projectId}/export.tar.gz?targetId=${encodeURIComponent(targetId)}`,
    },
  ];

  return (
    <>
      <PageHeader
        title={t('Code')}
        icon={<FileCode2 className="icon" aria-hidden />}
        meta={
          <>
            <HelpHint topic={t('workspace')}>
              {tx('Workspace path: {workspacePath}', {
                workspacePath: (
                  <span className="mono">
                    {workspacePath ?? project?.path ?? t('No workspace path available')}
                  </span>
                ),
              })}
            </HelpHint>
          </>
        }
        actions={
          <>
            <Select
              id="code-target-select"
              className="input code-target-select"
              aria-label={t('Workspace target')}
              value={targetId}
              onChange={(chosen) => onChangeTargetId(chosen)}
            >
              <option value="main">{project?.defaultBranch ?? t('main')}</option>
              {projectRuns.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.title ?? r.branch} ({statusName(r.status)})
                </option>
              ))}
            </Select>
            <MoreMenu items={menuItems} ariaLabel={t('Workspace actions')} />
          </>
        }
      />

      {Boolean(fileListError && !hasFileListData) && (
        <ViewErrorBanner
          label={t('Could not load workspace files')}
          error={fileListError}
          onRetry={onRetryFileList}
        />
      )}
      {error && (
        <div className="banner banner-error code-banner" role="alert">
          {error}
        </div>
      )}
      {/* Always there, so a screen reader hears each text as it appears. */}
      <div role="status">
        {statusMessage && <div className="banner banner-ok code-banner">{statusMessage}</div>}
      </div>
    </>
  );
}
