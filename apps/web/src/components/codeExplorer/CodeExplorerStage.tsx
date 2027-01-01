import { isWorktreeYmlPath } from '@emberline/protocol';
import { ArrowLeft, CopyX, Download, ExternalLink, Package, Save, Trash2, Undo2, X } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { Link } from 'wouter';
import { tabName } from '../../codeMemory';
import { isPdf, textPreviewKind } from '../../filePreview';
import { monacoTheme } from '../../monaco';
import { WORKTREE_EDIT_PARAM, worktreeYmlExplorerNote } from '../../projectSettings';
import { ErrorBoundary, ViewErrorBanner, ViewLoadingState } from '../ErrorBoundary';
import { type EditorPlace, MonacoEditor } from '../MonacoEditor';
import { useSelectedInView } from '../../hooks/useSelectedInView';
import { HelpHint } from '../ui/HelpHint';
import { MoreMenu } from '../ui/MoreMenu';
import {
  describeFileType,
  detectLanguage,
  FileTypeIcon,
  formatBytes,
  getFileDownloadUrl,
  type OpenTab,
} from './fileTypes';
import { FilePreview } from './FilePreview';
import { t, tx } from '../../i18n';
import { RadioGroup } from '../ui/RadioGroup';

export function CodeExplorerStage({
  projectId,
  projectSlug,
  targetId,
  tabs,
  activePath,
  activeTab,
  place,
  onBack,
  onSelectTab,
  onCloseTabs,
  onOpenLinkedFile,
  onChangeActiveContent,
  onRevertActiveFile,
  saving,
  onSaveActiveFile,
  onRetryActiveFile,
  onDeleteFile,
  themeMode,
  onAskAgent,
}: {
  projectId: string;
  projectSlug: string | undefined;
  targetId: string;
  tabs: OpenTab[];
  activePath: string | null;
  activeTab: OpenTab | null;
  /** Where in the open file to go. */
  place?: EditorPlace;
  /** On a phone, where the file took the place of the list. */
  onBack?: () => void;
  onSelectTab: (path: string) => void;
  onCloseTabs: (paths: string[]) => void;
  /** A preview links to this file of the workspace. */
  onOpenLinkedFile: (path: string) => void;
  onChangeActiveContent: (nextVal: string) => void;
  onRevertActiveFile?: () => void;
  saving: boolean;
  onSaveActiveFile: () => void;
  onRetryActiveFile?: (relPath: string) => void;
  onDeleteFile: (relPath: string) => void;
  themeMode: 'dark' | 'light';
  onAskAgent: () => void;
}) {
  const tabPaths = tabs.map((tab) => tab.path);
  const activeFileDescriptor = useMemo(
    () => (activeTab ? describeFileType(activeTab.path) : null),
    [activeTab],
  );
  // One choice for every file with a preview, so that reading on from tab to tab stays in it.
  const [view, setView] = useState<'code' | 'preview'>('code');
  const [placed, setPlaced] = useState(place);
  if (place !== placed) {
    setPlaced(place);
    // A preview has no lines.
    if (place) setView('code');
  }
  const previewKind =
    activeTab && !activeTab.binary && !activeTab.error ? textPreviewKind(activeTab.path) : null;
  const previewing = previewKind !== null && view === 'preview';
  const worktreeNote =
    activeTab && isWorktreeYmlPath(activeTab.path) ? worktreeYmlExplorerNote(targetId) : null;
  const activeDirty = Boolean(activeTab && !activeTab.binary && activeTab.content !== activeTab.savedContent);
  // What stands beside the tabs differs from file to file, and takes room from them.
  const strip = useRef<HTMLDivElement>(null);
  const beside = `${activeTab?.loading}/${activeTab?.binary}/${previewKind}/${activeDirty}`;
  useSelectedInView(strip, `${activePath}/${tabs.length}/${beside}`, true);
  const activeStateLine = activeTab
    ? activeTab.binary
      ? `${activeFileDescriptor?.label ?? t('Binary file')}, ${formatBytes(activeTab.sizeBytes)}`
      : isWorktreeYmlPath(activeTab.path)
        ? t('{detectLanguage}, {bytes}, Read-only', {
            detectLanguage: detectLanguage(activeTab.path),
            bytes: formatBytes(activeTab.sizeBytes),
          })
        : activeDirty
          ? t('{detectLanguage}, {bytes}, Unsaved changes', {
              detectLanguage: detectLanguage(activeTab.path),
              bytes: formatBytes(activeTab.sizeBytes),
            })
          : t('{detectLanguage}, {bytes}, Saved', {
              detectLanguage: detectLanguage(activeTab.path),
              bytes: formatBytes(activeTab.sizeBytes),
            })
    : '';

  return (
    <section className="panel code-stage-panel">
      {onBack && (
        <button type="button" className="btn btn-sm btn-ghost turn-back" onClick={onBack}>
          <ArrowLeft className="icon" aria-hidden />
          {t('Files')}
        </button>
      )}
      {tabs.length > 0 && (
        <div className="code-stage-bar">
          <div className="code-stage-tabs">
            <div ref={strip} className="code-stage-tabs-bar">
              {tabs.map((tab) => {
                const isDirty = !tab.binary && tab.content !== tab.savedContent;
                const active = tab.path === activePath;
                const desc = describeFileType(tab.path);
                return (
                  <div
                    key={tab.path}
                    data-selected={active || undefined}
                    className={`code-stage-tab${active ? ' code-stage-tab-active' : ''}`}
                    onClick={() => onSelectTab(tab.path)}
                  >
                    {/* The whole tab takes the click; the button is there for the keyboard. */}
                    <button
                      type="button"
                      className="code-stage-tab-name"
                      title={tab.path}
                      aria-current={active || undefined}
                    >
                      <FileTypeIcon icon={desc.icon} /> {tabName(tab.path, tabPaths)}
                    </button>
                    {isDirty && (
                      <span className="code-stage-tab-dirty" aria-label={t('Unsaved changes')}>
                        ●
                      </span>
                    )}
                    <button
                      type="button"
                      className="code-stage-tab-close"
                      onClick={(e) => {
                        e.stopPropagation();
                        onCloseTabs([tab.path]);
                      }}
                      aria-label={t('Close {path}', { path: tab.path })}
                    >
                      <X className="icon" aria-hidden />
                    </button>
                  </div>
                );
              })}
            </div>
            {tabs.length > 1 && (
              <MoreMenu
                compact
                icon={CopyX}
                ariaLabel={t('Close files')}
                items={[
                  { label: t('Close all'), onSelect: () => onCloseTabs(tabPaths) },
                  {
                    label: t('Close others'),
                    disabled: activePath === null,
                    onSelect: () => onCloseTabs(tabPaths.filter((path) => path !== activePath)),
                  },
                ]}
              />
            )}
          </div>
          {activeTab && (
            <div className="code-stage-actions">
              {previewKind && (
                <RadioGroup className="segmented" aria-label={t('How to show the file')}>
                  {(
                    [
                      ['code', t('Code')],
                      ['preview', t('Preview')],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      role="radio"
                      aria-checked={view === id}
                      className={view === id ? 'active' : undefined}
                      onClick={() => setView(id)}
                    >
                      {label}
                    </button>
                  ))}
                </RadioGroup>
              )}
              {activeDirty && onRevertActiveFile && (
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  disabled={saving}
                  onClick={() => {
                    if (window.confirm(t('Discard your unsaved changes to this file?'))) onRevertActiveFile();
                  }}
                >
                  <Undo2 className="icon" aria-hidden /> {t('Discard')}
                </button>
              )}
              <a
                href={getFileDownloadUrl(projectId, targetId, activeTab.path)}
                download={activeTab.path.split('/').pop() ?? activeTab.path}
                className="btn btn-sm btn-ghost code-stage-download-link"
              >
                <Download className="icon" aria-hidden /> {t('Download')}
              </a>
              {!activeTab.binary && !isWorktreeYmlPath(activeTab.path) && (
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  disabled={saving || !activeDirty}
                  onClick={onSaveActiveFile}
                >
                  {saving ? (
                    t('Saving…')
                  ) : (
                    <>
                      <Save className="icon" aria-hidden /> {t('Save')}
                    </>
                  )}
                </button>
              )}
            </div>
          )}
        </div>
      )}

      <div className="code-stage-body">
        {activeTab ? (
          activeTab.loading ? (
            <ViewLoadingState label={t('Loading {path}…', { path: activeTab.path })} />
          ) : activeTab.error ? (
            <div className="code-stage-error-wrap">
              <ViewErrorBanner
                label={t('Could not load {path}', { path: activeTab.path })}
                error={activeTab.error}
                onRetry={onRetryActiveFile ? () => onRetryActiveFile(activeTab.path) : undefined}
              />
            </div>
          ) : activeTab.binary ? (
            <div className="code-stage-binary-wrap">
              <div className="panel code-stage-binary-card">
                <div className="code-stage-binary-icon">
                  <FileTypeIcon icon={activeFileDescriptor?.icon ?? Package} />
                </div>
                <div>
                  <h2 className="code-stage-binary-title">
                    {activeTab.path.split('/').pop() ?? activeTab.path}
                  </h2>
                  <div className="muted mono small">{activeTab.path}</div>
                </div>

                <div className="code-stage-binary-badges">
                  <span className="badge badge-soft">
                    {activeFileDescriptor?.label ?? t('Binary / Non-Text File')}
                  </span>
                  <span className="badge mono">{formatBytes(activeTab.sizeBytes)}</span>
                </div>

                {/* An SVG too large for its preview is not drawn here either: it could freeze the page. */}
                {activeFileDescriptor?.previewKind === 'image' && !textPreviewKind(activeTab.path) && (
                  <div className="code-stage-media-box">
                    <img
                      src={getFileDownloadUrl(projectId, targetId, activeTab.path, true)}
                      alt={activeTab.path}
                      className="code-stage-media-img"
                    />
                  </div>
                )}

                {activeFileDescriptor?.previewKind === 'audio' && (
                  <audio
                    controls
                    src={getFileDownloadUrl(projectId, targetId, activeTab.path, true)}
                    className="code-stage-media-audio"
                  />
                )}

                {activeFileDescriptor?.previewKind === 'video' && (
                  <video
                    controls
                    src={getFileDownloadUrl(projectId, targetId, activeTab.path, true)}
                    className="code-stage-media-video"
                  />
                )}

                <p className="muted small code-stage-binary-note">
                  {t('Binary and media files cannot be edited as plain text.')}
                </p>

                <div className="code-stage-binary-actions">
                  <a
                    href={getFileDownloadUrl(projectId, targetId, activeTab.path)}
                    download={activeTab.path.split('/').pop() ?? activeTab.path}
                    className="btn btn-primary code-stage-download-link"
                  >
                    <Download className="icon" aria-hidden /> {t('Download file')}
                  </a>
                  {/* Never in a frame here: a link in a PDF would take the whole Emberline tab along. */}
                  {isPdf(activeTab.path) && navigator.pdfViewerEnabled && (
                    <a
                      href={getFileDownloadUrl(projectId, targetId, activeTab.path, true)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn code-stage-download-link"
                    >
                      <ExternalLink className="icon" aria-hidden /> {t('Open in new tab')}
                    </a>
                  )}
                  {!isWorktreeYmlPath(activeTab.path) && (
                    <button
                      type="button"
                      className="btn btn-ghost"
                      onClick={() => onDeleteFile(activeTab.path)}
                    >
                      <Trash2 className="icon" aria-hidden /> {t('Delete file')}
                    </button>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className="code-stage-editor-col">
              {worktreeNote && (
                <p className="muted small worktree-readonly-note">
                  {worktreeNote.text}{' '}
                  <Link href={`/projects/${projectId}/settings?${WORKTREE_EDIT_PARAM}`}>
                    {worktreeNote.link}
                  </Link>
                </p>
              )}
              {previewing && (
                <FilePreview
                  key={`${targetId}:${activeTab.path}`}
                  kind={previewKind}
                  projectId={projectId}
                  targetId={targetId}
                  path={activeTab.path}
                  content={activeTab.content}
                  onOpenFile={onOpenLinkedFile}
                />
              )}
              {/* Only hidden behind a preview: the editor keeps its undo history, cursor and scroll. */}
              <div className="code-stage-editor-wrap" hidden={previewing}>
                <ErrorBoundary resetKey={`${targetId}:${activeTab.path}`} compact>
                  <MonacoEditor
                    filePath={`${targetId}:${activeTab.path}`}
                    language={detectLanguage(activeTab.path)}
                    theme={monacoTheme(themeMode)}
                    value={activeTab.content}
                    readOnly={isWorktreeYmlPath(activeTab.path)}
                    place={place}
                    onChange={onChangeActiveContent}
                  />
                </ErrorBoundary>
              </div>
            </div>
          )
        ) : (
          <div className="code-stage-empty">
            <p className="code-stage-empty-line">{t('Select a file from the tree to view or edit.')}</p>
            <HelpHint topic={t('code editor')}>
              {tx(
                'Open any file in <span>/workspaces/{projectSlug}</span> to edit and save with Ctrl+S / ⌘S, preview media, or drop files onto the tree to upload.',
                { span: <span className="mono" />, projectSlug: projectSlug ?? projectId },
              )}
            </HelpHint>
          </div>
        )}
      </div>

      {activeTab && (
        <div className="code-stage-footer">
          <span className="code-stage-filepath mono">{activeTab.path}</span>
          <span className="code-stage-stateline">{activeStateLine}</span>
          <button type="button" className="btn btn-sm btn-ghost" onClick={onAskAgent}>
            {t('Ask an agent about this file')}
          </button>
        </div>
      )}
    </section>
  );
}
