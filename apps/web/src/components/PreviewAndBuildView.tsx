import type {
  ContainerPreviewOptionsResponse,
  MainPreviewStatus,
  PreviewUse,
  Project,
  RunPreviewStatus,
  StartPreviewBody,
  WorkspaceDemoTarget,
} from '@emberline/protocol';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useRef, useState } from 'react';
import { Link } from 'wouter';
import { Box, ExternalLink, Package, Play, RotateCw, Square } from 'lucide-react';
import { api, errorMessage } from '../api';
import {
  FRAMING_UNKNOWN_NOTE,
  OPEN_IN_NEW_TAB,
  choosePrimaryView,
  framingRefusedText,
  canStartAlone,
  framingView,
  headerOpenShown,
  leftOutText,
  recheckFraming,
  previewBadge,
  previewEmptyText,
  previewFrameMode,
  previewProblem,
} from '../containerPreview';
import {
  containerPreviewHint,
  containerPreviewHintShown,
  containerPreviewSettingsHref,
  readHintDismissed,
  writeHintDismissed,
} from '../containerPreviewSetup';
import { useApi } from '../hooks/useApi';
import { DEMO_IFRAME_SANDBOX } from '../sandbox';
import './projectStatus/project-status.css';
import { t, tServer } from '../i18n';

type PreviewStatus = RunPreviewStatus | MainPreviewStatus;

/** `<iframe credentialless>`: not in React's DOM types yet, so passed as a plain attribute. */
const CREDENTIALLESS = { credentialless: 'true' } as Record<string, string>;

/** Where a target's container preview is read, started and stopped. */
export function previewApiPath(projectId: string, target: Pick<WorkspaceDemoTarget, 'id' | 'kind'>): string {
  return target.kind === 'main' ? `/api/projects/${projectId}/preview` : `/api/runs/${target.id}/preview`;
}

/** One line pointing a command preview to Project settings, Container preview (spec section 3). */
export function ContainerPreviewHint({
  projectId,
  target,
  preview,
}: {
  projectId: string;
  target: WorkspaceDemoTarget;
  preview: PreviewStatus | undefined;
}) {
  // Dismissed in a past visit (storage) or in this one (state, which also covers failing storage).
  const [dismissedFor, setDismissedFor] = useState<string>();
  const dismissed = dismissedFor === projectId || readHintDismissed(projectId);
  // The same cached query as Project settings' box, fetched once per mount: file and commandPreview
  // change only with a commit or a save, so this observer adds no polling interval of its own.
  const options = useQuery({
    queryKey: ['api', `/api/projects/${projectId}/container-preview`],
    queryFn: () => api<ContainerPreviewOptionsResponse>(`/api/projects/${projectId}/container-preview`),
    enabled: !dismissed,
  });
  const file = options.data?.file;
  if (!file || !containerPreviewHintShown(options.data, target, preview, dismissed)) return null;
  const hint = containerPreviewHint(file);
  return (
    <p className="muted small container-preview-suggest" role="note">
      {hint.text} <Link href={containerPreviewSettingsHref(projectId)}>{hint.link}</Link>{' '}
      <button
        type="button"
        className="link-btn"
        aria-label={t('Dismiss this hint')}
        onClick={() => {
          writeHintDismissed(projectId);
          setDismissedFor(projectId);
        }}
      >
        {t('Dismiss')}
      </button>
    </p>
  );
}

/**
 * Preview & Build for one target: its container preview when it has one (compose preview service,
 * engine available), with the static build as a secondary view; otherwise just the static build.
 * Mounted only while the tab is open, so the status (a `compose ps` while it runs) is polled then.
 */
export function PreviewAndBuildView({
  project,
  target,
  engineAvailable,
  targetSelect,
  freshness,
  children,
}: {
  project: Project;
  target: WorkspaceDemoTarget;
  engineAvailable: boolean;
  /** The target picker, shown in the container view's header. */
  targetSelect: ReactNode;
  /** The static build's freshness line and badge, shown next to its toggle. */
  freshness: ReactNode;
  /** The static build view. */
  children: ReactNode;
}) {
  const path = previewApiPath(project.id, target);
  const poll = useApi<PreviewStatus>(path, (data) => (data?.status === 'starting' ? 2_000 : 8_000));
  const [showStatic, setShowStatic] = useState(false);
  const primary = choosePrimaryView(target, poll.data, engineAvailable);
  const hint = <ContainerPreviewHint projectId={project.id} target={target} preview={poll.data} />;

  if (primary === null && !poll.error) {
    return (
      <p className="muted small" role="status">
        {t('Checking for a container preview…')}
      </p>
    );
  }
  if (primary !== 'container' || !poll.data)
    return (
      <>
        {hint}
        {children}
      </>
    );

  return (
    <div className="preview-build">
      {hint}
      <div className="preview-build-switch">
        <div className="segmented" role="tablist" aria-label={t('Preview view')}>
          <button
            type="button"
            role="tab"
            aria-selected={!showStatic}
            className={showStatic ? '' : 'active'}
            onClick={() => setShowStatic(false)}
          >
            <Box className="icon" aria-hidden />{' '}
            {poll.data.kind === 'compose' ? t('Container preview') : t('Dev server preview')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={showStatic}
            className={showStatic ? 'active' : ''}
            onClick={() => setShowStatic(true)}
          >
            <Package className="icon" aria-hidden /> {t('Static build')}
          </button>
        </div>
        {/* The static view shows its own freshness line in its header. */}
        {!showStatic && freshness}
      </div>
      {showStatic ? (
        children
      ) : (
        <ContainerPreview
          key={path}
          status={poll.data}
          label={target.label}
          path={path}
          targetSelect={targetSelect}
          refresh={poll.refresh}
        />
      )}
    </div>
  );
}

function ContainerPreview({
  status,
  label,
  path,
  targetSelect,
  refresh,
}: {
  status: PreviewStatus;
  label: string;
  path: string;
  targetSelect: ReactNode;
  refresh: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string>();
  const [nonce, setNonce] = useState(0);
  const queryClient = useQueryClient();
  const inFlight = useRef(false);
  const [reloading, setReloading] = useState(false);
  const badge = previewBadge(status);
  const problem = previewProblem(status);
  const active = status.status === 'running' || status.status === 'starting';
  const unavailable = 'unavailable' in status ? status.unavailable : undefined;
  const frameMode = status.url ? previewFrameMode(window.location.protocol, status.url) : null;

  const usedBy = 'usedBy' in status ? status.usedBy : undefined;

  const act = async (action: 'start' | 'stop', body: StartPreviewBody = {}) => {
    setBusy(true);
    setActionError(undefined);
    try {
      await api<PreviewStatus>(`${path}/${action}`, 'POST', body);
    } catch (err) {
      setActionError(errorMessage(err));
    } finally {
      await refresh().catch(() => undefined);
      setBusy(false);
    }
  };

  // Reload probes the app's framing headers again (it may have been changed), then reloads the frame.
  const reloadPreview = async () => {
    if (inFlight.current) return;
    setActionError(undefined);
    setReloading(true);
    try {
      const r = await recheckFraming(inFlight, {
        post: () => api<PreviewStatus>(`${path}/framing`, 'POST', {}),
        show: (s) => queryClient.setQueryData(['api', path], s),
        refresh,
      });
      if (r.error) setActionError(errorMessage(r.error));
      if (r.ran) setNonce((n) => n + 1);
    } finally {
      setReloading(false);
    }
  };

  const framing = framingView(status);

  return (
    <div className="container-preview">
      <div className="container-preview-head">
        <div className="container-preview-title">
          <strong>{status.kind === 'compose' ? t('Container preview') : t('Dev server preview')}</strong>
          {targetSelect}
          <span className={badge.className}>{badge.text}</span>
          {(status.command ?? status.detectedCommand) && (
            <span className="mono muted small container-preview-command">
              {status.command ?? status.detectedCommand}
            </span>
          )}
        </div>
        <div className="actions">
          {active ? (
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void act('stop')}>
              <Square className="icon" aria-hidden /> {busy ? t('Stopping…') : t('Stop')}
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={busy}
              onClick={() => void act('start')}
            >
              <Play className="icon" aria-hidden /> {busy ? t('Starting…') : t('Start')}
            </button>
          )}
          {status.status === 'running' && status.url && (
            <>
              <button
                type="button"
                className="btn btn-sm"
                disabled={busy || reloading}
                onClick={() => void reloadPreview()}
              >
                <RotateCw className="icon" aria-hidden /> {reloading ? t('Reloading…') : t('Reload')}
              </button>
              {headerOpenShown(framing, frameMode) && (
                <a href={status.url} target="_blank" rel="noreferrer" className="btn btn-sm">
                  <ExternalLink className="icon" aria-hidden /> {t('Open')}
                </a>
              )}
            </>
          )}
        </div>
      </div>

      {actionError && (
        <div className="banner banner-error container-preview-banner" role="alert">
          {actionError}
        </div>
      )}
      {problem && (
        <div className="banner banner-error container-preview-banner" role="alert">
          <div>
            <strong>{problem.title}:</strong> {problem.detail}
          </div>
          {problem.hint && <div className="container-preview-hint">{problem.hint}</div>}
          {status.logs && (
            <details>
              <summary>
                {status.kind === 'compose' ? t('Container output (untrusted)') : t('Output (untrusted)')}
              </summary>
              <pre className="mono container-preview-logs">{status.logs}</pre>
            </details>
          )}
          {canStartAlone(status) && (
            <button
              type="button"
              className="btn btn-sm container-preview-alone"
              disabled={busy}
              onClick={() => void act('start', { alone: true })}
            >
              <Play className="icon" aria-hidden /> {t('Start without the other projects')}
            </button>
          )}
        </div>
      )}
      {status.note && status.status !== 'stopped' && (
        <p className="muted small container-preview-note" role="status">
          {tServer(status.note)}
        </p>
      )}
      {unavailable && status.status !== 'stopped' && (
        <p className="muted small container-preview-note">{unavailable}</p>
      )}
      {status.uses && <UsedProjects uses={status.uses} />}
      {usedBy && active && (
        <p className="muted small container-preview-note">
          {t('Also runs for the previews of: {names}', { names: [...new Set(usedBy)].join(', ') })}
        </p>
      )}

      {status.status === 'running' && status.url && frameMode && !frameMode.frame ? (
        <p className="muted small container-preview-empty" role="status">
          {frameMode.note}{' '}
          <a href={status.url} target="_blank" rel="noreferrer">
            {t('Open the preview')}
          </a>
        </p>
      ) : status.status === 'running' && status.url && framing === 'refused' ? (
        <div className="container-preview-empty container-preview-refused" role="status">
          <p>{framingRefusedText(status.framing?.reason ?? null)}</p>
          <a className="btn btn-sm btn-primary" href={status.url} target="_blank" rel="noreferrer">
            <ExternalLink className="icon" aria-hidden /> {OPEN_IN_NEW_TAB}
          </a>
        </div>
      ) : status.status === 'running' && status.url ? (
        <>
          {frameMode?.note && <p className="muted small container-preview-note">{frameMode.note}</p>}
          {/* The frame has no origin of its own (sandbox.ts), so the app's requests are cross-origin. */}
          {status.uses && (
            <p className="muted small container-preview-note">
              {t(
                'To protect your session, an app shown here may not load data from its own server. If data is missing, open it in a new tab.',
              )}
            </p>
          )}
          {framing === 'unknown' && (
            <p className="muted small container-preview-note">{FRAMING_UNKNOWN_NOTE}</p>
          )}
          <iframe
            key={nonce}
            className="container-preview-frame"
            src={status.url}
            sandbox={DEMO_IFRAME_SANDBOX}
            referrerPolicy="no-referrer"
            // Cookies ignore ports: without this the preview's server (the agent's code) would get
            // Emberline's session cookie. Chromium honours it; other browsers ignore the attribute.
            {...CREDENTIALLESS}
            title={
              status.kind === 'compose'
                ? t('Container preview - {label}', { label })
                : t('Preview - {label}', { label })
            }
          />
        </>
      ) : (
        <p className="muted small container-preview-empty">{previewEmptyText(status, label)}</p>
      )}
    </div>
  );
}

/** The projects of the group the app uses: whether each runs from main, and how the app finds it. */
function UsedProjects({ uses }: { uses: readonly PreviewUse[] }) {
  return (
    <section className="container-preview-uses" aria-label={t('Projects it uses')}>
      <span className="muted small">{t('Projects it uses, from main:')}</span>
      <ul>
        {uses.map((use) => {
          const badge = previewBadge({ ...use, port: null });
          return (
            <li key={use.projectId}>
              <strong>{use.name}</strong>
              {use.leftOut ? (
                <span className="muted small">{leftOutText(use.leftOut)}</span>
              ) : (
                <span className={badge.className}>{badge.text}</span>
              )}
              {!use.leftOut && use.variable && (
                <code className="mono muted small" title={t('The variable that holds its address')}>
                  {use.variable}
                </code>
              )}
              {use.url && (
                <a href={use.url} target="_blank" rel="noreferrer" className="small">
                  {t('Open')}
                </a>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
