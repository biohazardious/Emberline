import type { RunArtifact, RunBuildOutputsResponse } from '@emberline/protocol';
import { useQuery } from '@tanstack/react-query';
import { Copy, Download } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../api';
import { formatBytes, outputSystem } from '../../buildOutputs';
import { copyText } from '../../clipboard';
import { CopyFallback } from '../CopyFallback';
import { Disclosure } from '../ui/Disclosure';
import './run-files.css';
import { t } from '../../i18n';

/** What a run left behind besides code: what it built, and its screenshots, reports and traces. */
export function RunFiles({ runId, refreshKey }: { runId: string; refreshKey: string | null }) {
  const [manualCopy, setManualCopy] = useState<string>();
  const builds = useQuery({
    queryKey: ['run-builds', runId, refreshKey],
    queryFn: () => api<RunBuildOutputsResponse>(`/api/runs/${runId}/build-outputs`),
    retry: false,
  });
  const artifacts = useQuery({
    queryKey: ['run-artifacts', runId, refreshKey],
    queryFn: () => api<RunArtifact[]>(`/api/runs/${runId}/artifacts`),
    retry: false,
  });
  const built = builds.data?.outputs ?? [];
  const builtPaths = new Set(built.map((o) => o.path));
  const others = (artifacts.data ?? []).filter((a) => !builtPaths.has(a.path));
  const images = others.filter((a) => a.kind === 'image');
  const files = others.filter((a) => a.kind !== 'image');
  if (built.length + others.length === 0) return null;

  const raw = (path: string) => `/api/runs/${runId}/artifacts/raw?path=${encodeURIComponent(path)}`;
  const root = builds.data?.hostWorktreePath ?? builds.data?.worktreePath;
  const copy = async (path: string) => {
    const full = `${root}/${path}`;
    setManualCopy((await copyText(full)) ? undefined : full);
  };

  return (
    <section className="run-files" aria-label={t('Files this run made')}>
      {built.length > 0 && (
        <>
          <h2>{t('Builds')}</h2>
          <ul>
            {built.map((o) => (
              <li key={o.path}>
                <span className="run-file-name mono">{o.path}</span>
                <span className="muted">
                  {[outputSystem(o.platform), formatBytes(o.sizeBytes)].filter(Boolean).join(', ')}
                  {!o.tracked && t(', not in git')}
                </span>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={t('Copy the path of {name}', { name: o.name })}
                  onClick={() => void copy(o.path)}
                >
                  <Copy className="icon" aria-hidden />
                </button>
                <a
                  className="btn btn-sm"
                  aria-label={t('Download {name}', { name: o.name })}
                  href={`/api/runs/${runId}/build-outputs/download?path=${encodeURIComponent(o.path)}`}
                  download={o.name}
                >
                  <Download className="icon" aria-hidden /> {t('Download')}
                </a>
              </li>
            ))}
          </ul>
          {manualCopy && <CopyFallback text={manualCopy} onClose={() => setManualCopy(undefined)} />}
        </>
      )}
      {images.length > 0 && (
        <>
          <h2>{t('Pictures')}</h2>
          <div className="run-pictures">
            {images.map((a) => (
              <a key={a.path} href={raw(a.path)} target="_blank" rel="noreferrer" title={a.path}>
                <img src={raw(a.path)} alt={a.name} loading="lazy" />
              </a>
            ))}
          </div>
        </>
      )}
      {files.length > 0 && (
        <Disclosure
          label={
            files.length === 1
              ? t('1 report or trace')
              : t('{count} reports and traces', { count: files.length })
          }
        >
          <ul>
            {files.map((a) => (
              <li key={a.path}>
                <a className="run-file-name mono" href={raw(a.path)} target="_blank" rel="noreferrer">
                  {a.path}
                </a>
                <span className="muted">{formatBytes(a.sizeBytes)}</span>
              </li>
            ))}
          </ul>
        </Disclosure>
      )}
    </section>
  );
}
