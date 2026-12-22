import type { TimelineStep, TimelineTurn } from '@emberline/protocol';
import { Link } from 'wouter';
import { runPath } from '../../projectPaths';
import { stepWord, turnChecks, turnLine } from '../../runTurns';
import { Markdown } from '../Markdown';
import { ExpandableText } from '../RunOutcome';
import { StatusMark } from '../RunStatus';
import { t } from '../../i18n';

/** Names shown beside "changed files"; the Changes view has them all. */
const FILES_NAMED = 4;

function Step({ step }: { step: TimelineStep }) {
  if (step.kind === 'note') return <li className="turn-note">{step.text}</li>;
  const line = (
    <>
      <span className="turn-step-word">{stepWord(step)}</span> <code>{step.text}</code>
      {step.state === 'failed' && <span className="turn-failed"> {t('failed')}</span>}
      {step.state === 'stopped' && <span className="muted"> {t('stopped')}</span>}
    </>
  );
  return (
    <li>
      {step.output ? (
        <details>
          <summary>{line}</summary>
          <pre tabIndex={0}>{step.output}</pre>
        </details>
      ) : (
        line
      )}
    </li>
  );
}

/** One message to the agent and everything that came of it. */
export function TurnCard({
  runId,
  turn,
  active,
  now,
}: {
  runId: string;
  turn: TimelineTurn;
  /** The agent is on it now. */
  active: boolean;
  now: number;
}) {
  const checks = turnChecks(turn);
  const current = active ? turn.steps.findLast((s) => s.state === 'running') : undefined;
  const more = turn.files.length - FILES_NAMED;
  return (
    <article className="turn">
      {turn.prompt && (
        <div className="turn-prompt">
          <span className="sr-only">{t('You:')} </span>
          <ExpandableText text={turn.prompt} className="turn-prompt-text" />
        </div>
      )}
      {(turn.steps.length > 0 || active) && (
        <details className="turn-steps">
          <summary>
            {active && <StatusMark kind="working" />}
            {turnLine(turn, active, now)}
          </summary>
          <ol>
            {turn.stepsOmitted > 0 && (
              <li className="muted">
                {t('{stepsOmitted} earlier steps are not shown.', { stepsOmitted: turn.stepsOmitted })}
              </li>
            )}
            {turn.steps.map((step) => (
              <Step key={step.id} step={step} />
            ))}
          </ol>
        </details>
      )}
      {current && (
        <p className="turn-now">
          {stepWord(current)} <code>{current.text}</code>
        </p>
      )}
      {checks
        .filter((c) => c.failed)
        .map(({ step, text }) => (
          <section key={step.id} className="turn-check" aria-label={text}>
            <p>
              <strong className="turn-failed">{text}</strong> <code>{step.text}</code>
            </p>
            {step.output && <pre tabIndex={0}>{step.output}</pre>}
          </section>
        ))}
      {turn.answer && <Markdown text={turn.answer} />}
      {turn.error && (
        <p className="turn-failed turn-error" role="note">
          {turn.error}
        </p>
      )}
      {(checks.some((c) => !c.failed) || turn.files.length > 0) && (
        <p className="turn-made">
          {checks
            .filter((c) => !c.failed)
            .map(({ step, text }) => (
              <span key={step.id} className="turn-passed">
                {text}
              </span>
            ))}
          {turn.files.length > 0 && (
            <Link href={runPath(runId, 'changes')}>
              {turn.files.length === 1
                ? t('1 changed file')
                : t('{count} changed files', { count: turn.files.length })}
            </Link>
          )}
          {turn.files.length > 0 && (
            <span className="muted turn-files">
              {turn.files.slice(0, FILES_NAMED).join(', ')}
              {more > 0 && t(' and {more} more', { more })}
            </span>
          )}
        </p>
      )}
    </article>
  );
}
