import type {
  CollectBuildOutputsResponse,
  ProjectBuildOutput,
  ProjectBuildOutputsResponse,
} from '@emberline/protocol';
import { Check, Copy, Download, Package, Pin, PinOff, RefreshCw, Trash2, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'wouter';
import { api, errorMessage } from '../../api';
import {
  filterOutputs,
  formatBytes,
  outputKind,
  needsChmod,
  outputPath,
  outputSystem,
  usageFraction,
  usageText,
} from '../../buildOutputs';
import { copyText } from '../../clipboard';
import { SearchInput } from '../ui/SearchInput';
import { EmptyState } from '../ui/EmptyState';
import { CopyFallback } from '../CopyFallback';
import { ViewErrorBanner, ViewLoadingState } from '../ErrorBoundary';
import { HelpHint, MoreMenu, PageHeader } from '../ui';
import { useQueryParam } from '../../hooks/navigation';
import { useApi } from '../../hooks/useApi';
import { taskPath, runPath } from '../../projectPaths';
import { timeAgo } from '../../time';
import './builds.css';
import { t, tx } from '../../i18n';

/** Shows a build output's origin: the ticket (opens the board drawer), else the run, else "run removed". */
function Origin({ output, projectId }: { output: ProjectBuildOutput; projectId: string }) {
  if (output.ticketId) {
    return (
      <Link href={taskPath(projectId, output.ticketId)} className="mono builds-origin">
        {output.ticketKey ?? output.ticketTitle ?? t('ticket')}
      </Link>
    );
  }
  if (!output.runExists) return <span className="muted small">{t('run removed')}</span>;
  return (
    <Link href={runPath(output.runId, 'changes')} className="mono builds-origin">
      {t('run {runId}', { runId: output.runId.slice(0, 8) })}
    </Link>
  );
}

function RowActions({
  output,
  busy,
  copied,
  onCopy,
  onPin,
  onDelete,
}: {
  output: ProjectBuildOutput;
  busy: boolean;
  copied: boolean;
  onCopy: () => void;
  onPin: () => void;
  onDelete: () => void;
}) {
  const where = outputPath(output).where === 'host' ? t('on host') : t('in container');
  return (
    <div className="builds-actions">
      <a
        className="btn btn-sm"
        aria-label={t('Download {name}', { name: output.name })}
        href={`/api/build-outputs/${output.id}/download`}
        download={output.name}
      >
        <Download className="icon" aria-hidden="true" /> {t('Download')}
      </a>
      <MoreMenu
        ariaLabel={t('More actions for {name}', { name: output.name })}
        items={[
          {
            id: 'pin',
            label: output.pinned ? t('Unpin') : t('Pin'),
            icon: output.pinned ? (
              <PinOff className="icon" aria-hidden="true" />
            ) : (
              <Pin className="icon" aria-hidden="true" />
            ),
            disabled: busy,
            onSelect: onPin,
          },
          {
            id: 'copy',
            label: copied ? t('Copied path') : t('Copy path ({where})', { where }),
            icon: copied ? (
              <Check className="icon" aria-hidden="true" />
            ) : (
              <Copy className="icon" aria-hidden="true" />
            ),
            onSelect: onCopy,
          },
          {
            id: 'delete',
            label: t('Delete'),
            icon: <Trash2 className="icon" aria-hidden="true" />,
            danger: true,
            disabled: busy,
            onSelect: onDelete,
          },
        ]}
      />
    </div>
  );
}

export function BuildsView({ projectId }: { projectId: string }) {
  const [runFilter, setRunFilter] = useQueryParam('run');
  const [query, setQuery] = useState('');
  const [starting, setStarting] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [manualCopy, setManualCopy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // With a run filter the list also reports that run's handoff chain, which the filter matches.
  const runQuery = runFilter ? `?run=${encodeURIComponent(runFilter)}` : '';
  // Poll faster while a collect pass runs.
  const {
    data,
    error: loadError,
    loading,
    refresh,
  } = useApi<ProjectBuildOutputsResponse>(`/api/projects/${projectId}/build-outputs${runQuery}`, (latest) =>
    starting || latest?.collecting ? 2_000 : 8_000,
  );
  const collecting = (data?.collecting ?? false) || starting;

  useEffect(() => {
    if (!copiedId) return;
    const timer = setTimeout(() => setCopiedId(null), 1_500);
    return () => clearTimeout(timer);
  }, [copiedId]);

  const outputs = useMemo(
    () =>
      filterOutputs(data?.outputs ?? [], {
        query,
        runIds: runFilter ? (data?.runChain ?? [runFilter]) : null,
      }),
    [data?.outputs, data?.runChain, query, runFilter],
  );
  const pinnedBytes = (data?.outputs ?? []).filter((o) => o.pinned).reduce((sum, o) => sum + o.sizeBytes, 0);
  const quotaFull = data !== undefined && data.quotaBytes > 0 && pinnedBytes >= data.quotaBytes;

  async function collect() {
    setError(null);
    setStarting(true);
    try {
      await api<CollectBuildOutputsResponse>(`/api/projects/${projectId}/build-outputs/collect`, 'POST');
      await refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setStarting(false);
    }
  }

  async function mutate(output: ProjectBuildOutput, action: () => Promise<unknown>) {
    setError(null);
    setBusyId(output.id);
    try {
      await action();
      await refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusyId(null);
    }
  }

  async function copyPath(output: ProjectBuildOutput) {
    const { path } = outputPath(output);
    if (await copyText(path)) {
      setManualCopy(null);
      setCopiedId(output.id);
    } else {
      setManualCopy(path);
    }
  }

  const total = data?.outputs.length ?? 0;
  const fraction = data ? usageFraction(data.usedBytes, data.quotaBytes) : 0;
  const last = data?.lastCollect;

  return (
    <div className="page-fill builds-page">
      <PageHeader
        title={t('Builds')}
        actions={
          <button
            type="button"
            className="btn btn-sm"
            disabled={collecting || !data}
            onClick={() => void collect()}
          >
            <RefreshCw className={`icon${collecting ? ' icon-spin' : ''}`} aria-hidden="true" />{' '}
            {collecting ? t('Collecting…') : t('Collect now')}
          </button>
        }
      />

      {data && (
        <section className="panel builds-usage" aria-label={t('Archive usage')}>
          <div className="builds-meter-line">
            <strong className="mono">{usageText(data.usedBytes, data.quotaBytes)}</strong>
            <progress
              className={`builds-meter${fraction >= 0.9 ? ' warn' : ''}`}
              max={100}
              value={Math.round(fraction * 100)}
              aria-label={t('Archive usage')}
            />
            {quotaFull && <span className="badge badge-bad">{t('quota full')}</span>}
            <HelpHint topic={t('output retention')}>
              <div className="builds-help-copy">
                <p>
                  {t(
                    'Archived build outputs survive worktree cleanup. When the archive reaches its quota, the oldest unpinned files are evicted first; pinned files are kept until you unpin or delete them.',
                  )}
                </p>
                <p>
                  {data.hostArchiveDir ? t('Host archive: ') : t('Container archive: ')}
                  <code className="mono">{data.hostArchiveDir ?? data.archiveDir}</code>
                </p>
                {last && !collecting && (
                  <p>
                    {t('Last collect {timeAgo}: {archived} archived, {skipped} unchanged, {failed} failed.', {
                      timeAgo: timeAgo(last.finishedAt),
                      archived: last.archived,
                      skipped: last.skipped,
                      failed: last.failed,
                    })}
                  </p>
                )}
              </div>
            </HelpHint>
          </div>
          {quotaFull && (
            <p className="muted small">
              {t('Pinned outputs fill the quota. Unpin or delete files, or raise the quota in Settings.')}
            </p>
          )}
        </section>
      )}

      {Boolean(loadError) && (
        <ViewErrorBanner label={t('Could not load the builds')} error={loadError} onRetry={refresh} />
      )}
      {error && (
        <div className="said">
          <div className="banner banner-error" role="alert">
            {error}
          </div>
        </div>
      )}

      {manualCopy && <CopyFallback text={manualCopy} onClose={() => setManualCopy(null)} />}

      {total > 0 && (
        <div className="builds-filters">
          {runFilter && (
            <button type="button" className="chip-btn chip-on" onClick={() => setRunFilter(null)}>
              {t('Only one run')} <X className="icon" aria-hidden="true" />
              <span className="sr-only">{t('Clear the run filter')}</span>
            </button>
          )}
          <SearchInput
            className="builds-search"
            ariaLabel={t('Filter builds')}
            placeholder={t('Filter by name, kind or task')}
            value={query}
            onChange={setQuery}
          />
        </div>
      )}

      {loading && !data && !loadError && <ViewLoadingState label={t('Loading the builds…')} />}

      {data && total === 0 && (
        <EmptyState icon={Package} title={t('No builds yet.')}>
          {t(
            'Programs, APKs, installers and firmware that a run builds are kept here when it finishes. Collect now also looks in the worktrees of earlier runs.',
          )}
        </EmptyState>
      )}

      {total > 0 && outputs.length === 0 && (
        <div className="empty">
          <p>{t('No build matches the filter.')}</p>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              setQuery('');
              setRunFilter(null);
            }}
          >
            {t('Clear filter')}
          </button>
        </div>
      )}

      {outputs.some(needsChmod) && (
        <p className="muted small">
          {tx(
            'A program for Linux or macOS has to be made executable once after the download: <code>chmod +x name</code>',
            { code: <code className="mono" /> },
          )}
        </p>
      )}

      {outputs.length > 0 && (
        <table className="builds-table">
          <thead>
            <tr>
              <th scope="col">{t('Name')}</th>
              <th scope="col">{t('Kind')}</th>
              <th scope="col">{t('Size')}</th>
              <th scope="col">{t('Date')}</th>
              <th scope="col">{t('Pinned')}</th>
              <th scope="col">
                <span className="sr-only">{t('Actions')}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {outputs.map((o) => (
              <tr key={o.id}>
                <td>
                  <div className="builds-name-cell">
                    <strong className="mono">{o.name}</strong>
                    <Origin output={o} projectId={projectId} />
                  </div>
                </td>
                <td className="muted small">
                  {[outputKind(o), outputSystem(o.platform)].filter(Boolean).join(', ')}
                </td>
                <td className="mono">{formatBytes(o.sizeBytes)}</td>
                <td className="muted small mono">{timeAgo(o.archivedAt)}</td>
                <td>
                  {o.pinned ? (
                    <span className="badge badge-ok">{t('pinned')}</span>
                  ) : (
                    <span className="muted">—</span>
                  )}
                </td>
                <td>
                  <RowActions
                    output={o}
                    busy={busyId === o.id}
                    copied={copiedId === o.id}
                    onCopy={() => void copyPath(o)}
                    onPin={() =>
                      void mutate(o, () => api(`/api/build-outputs/${o.id}`, 'PATCH', { pinned: !o.pinned }))
                    }
                    onDelete={() => void mutate(o, () => api(`/api/build-outputs/${o.id}`, 'DELETE'))}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
