import { type Analysis, type AnalysisArea, type AnalysisSummary, FINDING_LEVELS } from '@emberline/protocol';
import { AREA_TEXT, countsText, LEVEL_TEXT, newCounts, reportWhen, sumOf as sum } from '../../analysisText';
import { t } from '../../i18n';

type Counts = AnalysisSummary['counts'];

const countOf = (findings: Analysis['findings']): Counts => {
  const count = (level: keyof Counts) => findings.filter((f) => f.level === level).length;
  return { urgent: count('urgent'), important: count('important'), minor: count('minor') };
};
const parts = (counts: Counts) => FINDING_LEVELS.filter((level) => counts[level] > 0);

/** The report at a glance: how urgent, about what, and whether it gets better. */
export function AnalysisCharts({
  visible,
  report,
  earlier,
  areas,
  area,
  onArea,
  onOpen,
}: {
  /** What the report shows now, without the suggestions. */
  visible: Analysis['findings'];
  report: Analysis;
  /** The last analyses that looked for the same, this one included, oldest first. */
  earlier: readonly AnalysisSummary[];
  areas: readonly AnalysisArea[];
  area: AnalysisArea | null;
  onArea: (area: AnalysisArea | null) => void;
  onOpen: (id: number) => void;
}) {
  const byArea = areas.map((a) => ({ area: a, counts: countOf(visible.filter((f) => f.area === a)) }));
  const mostInArea = Math.max(...byArea.map((a) => sum(a.counts)));
  const mostInOne = Math.max(...earlier.map((a) => sum(a.counts)), 1);
  return (
    <section className="analysis-card analysis-charts">
      <Ring counts={countOf(visible)} />
      <div>
        <h3>{t('By topic')}</h3>
        <div className="analysis-topics" role="group" aria-label={t('Topic')}>
          {byArea.map(({ area: a, counts }) => (
            <button
              key={a}
              type="button"
              aria-pressed={area === a}
              title={countsText(counts)}
              onClick={() => onArea(area === a ? null : a)}
            >
              <span>{AREA_TEXT[a]}</span>
              <span className="analysis-bar">
                <span style={{ width: `${(sum(counts) / mostInArea) * 100}%` }}>
                  <Segments counts={counts} />
                </span>
              </span>
              <span>{sum(counts)}</span>
            </button>
          ))}
        </div>
      </div>
      {earlier.length > 1 && (
        <div>
          <h3>{t('New in the last analyses')}</h3>
          <div className="analysis-trend">
            {earlier.map((one) => {
              const fresh = newCounts(one);
              const older = sum(one.counts) - sum(fresh);
              const words = [
                `${reportWhen(one)}: ${countsText(fresh)}`,
                older > 0 && t('{n} older', { n: older }),
              ]
                .filter(Boolean)
                .join(', ');
              return (
                <button
                  key={one.id}
                  type="button"
                  aria-label={words}
                  title={words}
                  aria-current={one.id === report.id || undefined}
                  onClick={() => onOpen(one.id)}
                >
                  <span>{sum(fresh)}</span>
                  <span
                    className="analysis-column"
                    style={{ height: `${Math.max((sum(one.counts) / mostInOne) * 72, 2)}px` }}
                  >
                    {older > 0 && <i className="analysis-fill-older" style={{ flexGrow: older }} />}
                    <Segments counts={fresh} />
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}

const Segments = ({ counts }: { counts: Counts }) =>
  parts(counts).map((level) => (
    <i key={level} className={`analysis-fill-${level}`} style={{ flexGrow: counts[level] }} />
  ));

const RADIUS = 46;
const AROUND = 2 * Math.PI * RADIUS;
const GAP = 3;

function Ring({ counts }: { counts: Counts }) {
  const all = sum(counts);
  const shown = parts(counts);
  const gap = shown.length > 1 ? GAP : 0;
  const lengthOf = (level: keyof Counts) => (counts[level] / all) * AROUND;
  return (
    <div className="analysis-ring">
      <svg viewBox="0 0 108 108" aria-hidden>
        {shown.map((level, i) => {
          const before = shown.slice(0, i).reduce((length, l) => length + lengthOf(l), 0);
          const length = Math.max(lengthOf(level) - gap, 1);
          return (
            <circle
              key={level}
              className={`analysis-line-${level}`}
              cx="54"
              cy="54"
              r={RADIUS}
              strokeDasharray={`${length} ${AROUND - length}`}
              strokeDashoffset={-before}
            />
          );
        })}
        <text x="54" y="56">
          {all}
        </text>
      </svg>
      <dl>
        {FINDING_LEVELS.map((level) => (
          <div key={level}>
            <dt className={`analysis-dot analysis-dot-${level}`}>{LEVEL_TEXT[level]}</dt>
            <dd>{counts[level]}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
