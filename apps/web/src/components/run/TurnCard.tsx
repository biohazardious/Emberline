import {
  GROUP_CONTEXT_HEADING,
  PROJECT_SUMMARY_HEADING,
  type TimelineStep,
  type TimelineTurn,
} from '@emberline/protocol';
import { useState } from 'react';
import { Link } from 'wouter';
import { runPath } from '../../projectPaths';
import { duration, liveSteps, stepWord, turnChecks, turnLine } from '../../runTurns';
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

/** What the agent does now, with how long it is at it, so waiting looks different from working. */
function LiveSteps({ turn, now }: { turn: TimelineTurn; now: number }) {
  const { steps, quietFor } = liveSteps(turn, now);
  if (steps.length === 0) return null;
  return (
    <div className="turn-live">
      <ol aria-label={t('Latest steps')}>
        {steps.map((step) => (
          <li key={step.id} data-state={step.state}>
            <span className="turn-step-word">{stepWord(step)}</span> <code>{step.text}</code>
            {step.state === 'failed' && <span className="turn-failed">{t('failed')}</span>}
            {step.state === 'running' && step.at && (
              <span className="turn-live-time">{duration(now - Date.parse(step.at))}</span>
            )}
          </li>
        ))}
      </ol>
      {quietFor !== null && (
        <p>
          {t('No new step for {duration}. The agent is thinking, or its model is slow to answer.', {
            duration: duration(quietFor),
          })}
        </p>
      )}
    </div>
  );
}

/** What the person wrote. What Emberline told the agent about the project is a press away. */
function Prompt({ text }: { text: string }) {
  const [all, setAll] = useState(false);
  const at = Math.min(
    ...[PROJECT_SUMMARY_HEADING, GROUP_CONTEXT_HEADING]
      .map((heading) => text.indexOf(`\n${heading}`))
      .filter((i) => i > 0),
  );
  const own = Number.isFinite(at) ? text.slice(0, at).trimEnd() : '';
  if (!own) return <ExpandableText text={text} className="turn-prompt-text" />;
  return (
    <>
      <ExpandableText text={own} className="turn-prompt-text" />
      <button type="button" className="link-btn" aria-expanded={all} onClick={() => setAll(!all)}>
        {all ? t('Hide what Emberline added') : t('Show what Emberline added')}
      </button>
      {all && <p className="turn-prompt-text turn-prompt-added">{text.slice(at).trim()}</p>}
    </>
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
  const more = turn.files.length - FILES_NAMED;
  return (
    <article className="turn">
      {turn.prompt && (
        <div className="turn-prompt">
          <span className="sr-only">{t('You:')} </span>
          <Prompt text={turn.prompt} />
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
      {active && <LiveSteps turn={turn} now={now} />}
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
