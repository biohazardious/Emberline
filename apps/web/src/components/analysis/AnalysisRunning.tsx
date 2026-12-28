import type { AnalysisStep, AnalysisSummary } from '@emberline/protocol';
import { Check, Circle, CircleX, LoaderCircle } from 'lucide-react';
import { progressText, stepName, stepText } from '../../analysisText';
import { t, tServer } from '../../i18n';

const ICON = {
  waiting: Circle,
  running: LoaderCircle,
  done: Check,
  failed: CircleX,
  stopped: Circle,
} as const;

/** What each part does while an analysis runs. */
export function AnalysisRunning({
  analysis,
  busy,
  onStop,
  onShowFound,
}: {
  analysis: AnalysisSummary;
  busy: boolean;
  onStop: () => void;
  onShowFound: () => void;
}) {
  const found = Object.values(analysis.counts).some((n) => n > 0);
  return (
    <section className="analysis-running">
      <div>
        <h2>{t('Looking at your project')}</h2>
        <p className="muted">{progressText(analysis.steps)}</p>
      </div>
      <ul className="analysis-card" aria-live="polite">
        {analysis.steps.map((step) => (
          <StepRow key={step.topic} step={step} />
        ))}
      </ul>
      <div className="actions">
        {found && (
          <button type="button" className="btn" onClick={onShowFound}>
            {t('Found so far')}
          </button>
        )}
        <button type="button" className="btn btn-ghost" disabled={busy} onClick={onStop}>
          {t('Stop')}
        </button>
      </div>
    </section>
  );
}

function StepRow({ step }: { step: AnalysisStep }) {
  const Icon = ICON[step.state];
  return (
    <li className={`analysis-step analysis-step-${step.state}`}>
      <Icon className={`icon${step.state === 'running' ? ' icon-spin' : ''}`} aria-hidden />
      <span>
        <strong>{stepName(step)}</strong>
        {step.error && <span className="muted small">{tServer(step.error)}</span>}
      </span>
      <span className="analysis-step-state">{stepText(step)}</span>
    </li>
  );
}
