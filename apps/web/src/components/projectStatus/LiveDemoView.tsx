import type { Project, WorkspaceDemoTarget } from '@emberline/protocol';
import { Bug, ExternalLink, Hammer, Maximize2, Minimize2, RotateCw, Wrench } from 'lucide-react';
import type { RefObject } from 'react';
import { DEMO_IFRAME_SANDBOX } from '../../sandbox';
import { PreviewAndBuildView } from '../PreviewAndBuildView';
import { Disclosure } from '../ui/Disclosure';
import { DemoFreshness, type DemoRuntimeError } from './projectStatusHelpers';
import { Select } from '../ui/Select';
import { targetLabel } from './targetLabel';
import { t, tServer } from '../../i18n';

export function LiveDemoView({
  project,
  targets,
  activeTarget,
  engineAvailable,
  fullscreen,
  onToggleFullscreen,
  iframeNonce,
  onBumpIframeNonce,
  onSelectTarget,
  buildingTargetId,
  onBuildAndPlay,
  demoFrameRef,
  demoErrors,
  onClearDemoErrors,
  onFixDemoError,
  onAskForChange,
  lastBuildOutput,
  onClearBuildOutput,
}: {
  project: Project;
  targets: WorkspaceDemoTarget[];
  activeTarget: WorkspaceDemoTarget;
  engineAvailable: boolean;
  fullscreen: boolean;
  onToggleFullscreen: () => void;
  iframeNonce: number;
  onBumpIframeNonce: () => void;
  onSelectTarget: (targetId: string) => void;
  buildingTargetId: string | undefined;
  onBuildAndPlay: (target: WorkspaceDemoTarget) => void;
  demoFrameRef: RefObject<HTMLIFrameElement | null>;
  demoErrors: DemoRuntimeError[];
  onClearDemoErrors: () => void;
  onFixDemoError: (errItem: DemoRuntimeError) => void;
  onAskForChange: () => void;
  lastBuildOutput: string;
  onClearBuildOutput: () => void;
}) {
  return (
    <PreviewAndBuildView
      project={project}
      target={activeTarget}
      engineAvailable={engineAvailable}
      freshness={<DemoFreshness target={activeTarget} />}
      targetSelect={
        <Select
          className="input preview-target-select"
          aria-label={t('Preview target')}
          value={activeTarget.id}
          onChange={(chosen) => onSelectTarget(chosen)}
        >
          {targets.map((target) => (
            <option key={target.id} value={target.id}>
              {targetLabel(target)}
            </option>
          ))}
        </Select>
      }
    >
      <div>
        {activeTarget.demoUrl ? (
          <div className={fullscreen ? 'live-demo-shell-fullscreen' : 'live-demo-shell'}>
            <div className="live-demo-head">
              <div className="live-demo-title-group">
                <span className="live-demo-live-label">{t('Live preview')}</span>
                <Select
                  className="input live-demo-target-select"
                  aria-label={t('Static preview target')}
                  value={activeTarget.id}
                  onChange={(chosen) => {
                    onSelectTarget(chosen);
                    onBumpIframeNonce();
                  }}
                >
                  {targets.map((target) => (
                    <option key={target.id} value={target.id}>
                      {targetLabel(target)}{' '}
                      {target.demoEntryRelPath
                        ? `(${target.demoEntryRelPath})`
                        : `(${target.detectedStack ? tServer(target.detectedStack) : t('no bundle')})`}
                    </option>
                  ))}
                </Select>
                <span className="mono muted small">{activeTarget.demoEntryRelPath}</span>
                <DemoFreshness target={activeTarget} />
              </div>

              <div className="actions">
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    onClearDemoErrors();
                    onBumpIframeNonce();
                  }}
                >
                  <RotateCw className="icon" aria-hidden /> {t('Reload')}
                </button>
                <button type="button" className="btn btn-sm" onClick={onAskForChange}>
                  {t('Ask for a change')}
                </button>
                <button type="button" className="btn btn-sm" onClick={onToggleFullscreen}>
                  {fullscreen ? (
                    <>
                      <Minimize2 className="icon" aria-hidden /> {t('Exit fullscreen')}
                    </>
                  ) : (
                    <>
                      <Maximize2 className="icon" aria-hidden /> {t('Fullscreen')}
                    </>
                  )}
                </button>
                <a href={activeTarget.demoUrl} target="_blank" rel="noreferrer" className="btn btn-sm">
                  <ExternalLink className="icon" aria-hidden /> {t('Open tab')}
                </a>
              </div>
            </div>

            {demoErrors.length > 0 && (
              <div className="banner banner-error live-demo-error-banner" role="alert">
                <div className="live-demo-error-body">
                  <strong>
                    <Bug className="icon" aria-hidden />{' '}
                    {t('Runtime error ({timestamp}):', { timestamp: demoErrors[0]!.timestamp })}
                  </strong>
                  <div className="mono live-demo-error-msg">{demoErrors[0]!.message}</div>
                </div>
                <div className="actions">
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={() => onFixDemoError(demoErrors[0]!)}
                  >
                    <Wrench className="icon" aria-hidden /> {t('Fix error')}
                  </button>
                  <button type="button" className="btn btn-sm btn-ghost" onClick={onClearDemoErrors}>
                    {t('Dismiss')}
                  </button>
                </div>
              </div>
            )}

            <iframe
              ref={demoFrameRef}
              key={`${activeTarget.id}-${iframeNonce}`}
              src={`${activeTarget.demoUrl}?v=${iframeNonce}`}
              sandbox={DEMO_IFRAME_SANDBOX}
              title={t('Live Preview - {label}', { label: targetLabel(activeTarget) })}
              className="live-demo-iframe"
            />
          </div>
        ) : (
          <div className="build-console-card">
            <div className="build-console-head">
              <div className="live-demo-title-group">
                <span className="build-console-title">
                  <Wrench className="icon" aria-hidden /> {t('Build and verify')}
                </span>
                <Select
                  className="input live-demo-target-select"
                  aria-label={t('Build target')}
                  value={activeTarget.id}
                  onChange={(chosen) => onSelectTarget(chosen)}
                >
                  {targets.map((target) => (
                    <option key={target.id} value={target.id}>
                      {targetLabel(target)} (
                      {target.detectedStack
                        ? tServer(target.detectedStack)
                        : t('{fileCount} files', { fileCount: target.fileCount })}
                      )
                    </option>
                  ))}
                </Select>
                <DemoFreshness target={activeTarget} />
              </div>

              <div className="actions">
                {activeTarget.hasBuildScript && (
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    disabled={buildingTargetId === activeTarget.id}
                    onClick={() => onBuildAndPlay(activeTarget)}
                  >
                    {buildingTargetId === activeTarget.id ? (
                      t('Building…')
                    ) : (
                      <>
                        <Hammer className="icon" aria-hidden /> {t('Run build')}
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>

            <div className="build-console-stack-bar">
              <span className="muted">{t('Stack:')}</span>
              <span className="badge mono">
                {activeTarget.detectedStack ? tServer(activeTarget.detectedStack) : t('Custom')}
              </span>
              {activeTarget.buildCommand && (
                <>
                  <span className="muted">{t('Command:')}</span>
                  <span className="badge badge-soft mono">{activeTarget.buildCommand}</span>
                </>
              )}
              {activeTarget.detectedLayers && activeTarget.detectedLayers.length > 0 && (
                <>
                  <span className="muted">{t('Layers:')}</span>
                  {activeTarget.detectedLayers.map((layer) => (
                    <span key={layer} className="badge">
                      {tServer(layer)}
                    </span>
                  ))}
                </>
              )}
            </div>

            <p className="muted">
              {t(
                'Run the build check to compile or verify this workspace target, or open Browser to inspect a running web server.',
              )}
            </p>

            <Disclosure label={t('Build logs')}>
              <div className="build-console-log-wrap">
                {lastBuildOutput ? (
                  <>
                    <div className="build-console-log-head">
                      <span className="mono muted">{t('Last build output')}</span>
                      <button type="button" className="btn btn-sm btn-ghost" onClick={onClearBuildOutput}>
                        {t('Clear log')}
                      </button>
                    </div>
                    <pre className="mono build-console-pre">{lastBuildOutput}</pre>
                  </>
                ) : (
                  <p className="muted">{t('No build output recorded in this session yet.')}</p>
                )}
              </div>
            </Disclosure>
          </div>
        )}
      </div>
    </PreviewAndBuildView>
  );
}
