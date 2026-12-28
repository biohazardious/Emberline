import type { AnalysesView, Analysis, AnalysisSummary } from '@emberline/protocol';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useLocation, useSearch } from 'wouter';
import { api, errorMessage } from '../api';
import { reportWhen } from '../analysisText';
import { AnalysisPicker } from '../components/analysis/AnalysisPicker';
import { AnalysisReport } from '../components/analysis/AnalysisReport';
import { AnalysisRunning } from '../components/analysis/AnalysisRunning';
import '../components/analysis/analysis.css';
import { MissingFolder } from '../components/MissingFolder';
import { SectionState } from '../components/SectionState';
import { PageHeader } from '../components/ui/PageHeader';
import { Select } from '../components/ui/Select';
import { useApi } from '../hooks/useApi';
import { useProject } from '../hooks/useProjects';
import { t } from '../i18n';
import { projectPath } from '../projectPaths';
import { toastError } from '../toast';

/** Looks the whole project over, and shows what was found. */
export function AnalysisPage({ projectId }: { projectId: string }) {
  const { project } = useProject(projectId, 30_000);
  const params = new URLSearchParams(useSearch());
  const [, navigate] = useLocation();
  const client = useQueryClient();
  const url = `/api/projects/${projectId}/analyses`;
  // Live events tell of changes; this is for a connection that was away.
  const list = useApi<AnalysesView>(url, 30_000);
  const view = list.data;
  const asked = view?.analyses.find((a) => String(a.id) === params.get('report'));
  const current = asked ?? view?.analyses[0];
  const running = view?.analyses.find((a) => a.state === 'running');
  // One at a time: while one runs, that one is shown instead of a new choice.
  const picking = view !== undefined && !running && (!current || params.get('new') !== null);
  const shown = params.get('new') !== null ? (running ?? current) : current;
  const [soFar, setSoFar] = useState<number | null>(null);
  const [stopping, setStopping] = useState(false);

  const open = (id: number) => navigate(projectPath(projectId, 'analysis', { report: String(id) }));
  const refresh = () => client.invalidateQueries({ queryKey: ['api', url] });
  const stop = async (id: number) => {
    setStopping(true);
    try {
      await api(`${url}/${id}/stop`, 'POST');
      await client.invalidateQueries({ queryKey: ['api', `${url}/${id}`] });
      await refresh();
    } catch (error) {
      toastError(errorMessage(error));
    } finally {
      setStopping(false);
    }
  };
  const started = (analysis: AnalysisSummary) => {
    client.setQueryData<AnalysesView>(
      ['api', url],
      (now) => now && { ...now, analyses: [analysis, ...now.analyses.filter((a) => a.id !== analysis.id)] },
    );
    open(analysis.id);
    void refresh();
  };

  const retry = async (id: number) => {
    await api(`${url}/${id}/retry`, 'POST');
    setSoFar(null);
    await refresh();
  };
  const actions = shown && (
    <>
      {picking ? (
        <button type="button" className="btn btn-sm" onClick={() => open(shown.id)}>
          {t('Back to report')}
        </button>
      ) : (
        <>
          <Select
            className="input analysis-history"
            aria-label={t('Report')}
            value={shown.id}
            onChange={(id) => open(Number(id))}
          >
            {view!.analyses.map((a) => (
              <option key={a.id} value={a.id}>
                {reportWhen(a)}
              </option>
            ))}
          </Select>
          {!running && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => navigate(projectPath(projectId, 'analysis', { new: '1' }))}
            >
              {t('New analysis')}
            </button>
          )}
        </>
      )}
    </>
  );

  return (
    <div className="page-fill analysis-page">
      <PageHeader title={t('Analysis')} context={project?.name} actions={actions} />
      {project?.folder ? (
        <MissingFolder project={project} />
      ) : !view ? (
        <SectionState
          loading={list.loading}
          error={list.error}
          onRetry={list.refresh}
          errorPrefix={t('Could not load the analyses')}
        />
      ) : picking || !shown ? (
        <AnalysisPicker projectId={projectId} view={view} onStarted={started} />
      ) : shown.state === 'running' && soFar !== shown.id ? (
        <AnalysisRunning
          analysis={shown}
          busy={stopping}
          onStop={() => void stop(shown.id)}
          onShowFound={() => setSoFar(shown.id)}
        />
      ) : (
        <Report
          key={shown.id}
          projectId={projectId}
          summary={shown}
          analyses={view.analyses}
          onOpen={open}
          onBack={() => setSoFar(null)}
          onRetry={() => retry(shown.id)}
          onChanged={refresh}
        />
      )}
    </div>
  );
}

function Report({
  projectId,
  summary,
  analyses,
  onOpen,
  onBack,
  onRetry,
  onChanged,
}: {
  projectId: string;
  summary: AnalysisSummary;
  analyses: readonly AnalysisSummary[];
  onOpen: (id: number) => void;
  onBack: () => void;
  onRetry: () => Promise<void>;
  onChanged: () => Promise<void>;
}) {
  const report = useApi<Analysis>(`/api/projects/${projectId}/analyses/${summary.id}`, 30_000);
  if (!report.data)
    return (
      <SectionState
        loading={report.loading}
        error={report.error}
        onRetry={report.refresh}
        errorPrefix={t('Could not load the report')}
      />
    );
  return (
    <>
      {summary.state === 'running' && (
        <button type="button" className="btn btn-sm btn-ghost turn-back" onClick={onBack}>
          {t('Back to progress')}
        </button>
      )}
      <AnalysisReport
        projectId={projectId}
        report={report.data}
        analyses={analyses}
        onOpen={onOpen}
        onRetry={onRetry}
        onChanged={(next) => {
          report.setData(next);
          void onChanged();
        }}
      />
    </>
  );
}
