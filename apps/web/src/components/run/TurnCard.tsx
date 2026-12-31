import {
  isEmberlineRequest,
  successorExtra,
  type TimelineStep,
  type TimelineTurn,
  withoutProjectSummary,
} from '@emberline/protocol';
import { GitBranch } from 'lucide-react';
import { memo, useState } from 'react';
import { Link } from 'wouter';
import { runPath } from '../../projectPaths';
import { useNow } from '../../time';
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
function LiveSteps({ turn }: { turn: TimelineTurn }) {
  const now = useNow(1_000);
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

/** The first line of the message at work; only this and the latest steps move with the clock. */
function WorkingLine({ turn }: { turn: TimelineTurn }) {
  return turnLine(turn, true, useNow(1_000));
}

/** What the person wrote. What Emberline told the agent about the project and its group is a press away. */
function Prompt({ text }: { text: string }) {
  const [all, setAll] = useState(false);
  const task = withoutProjectSummary(text);
  // What a new session was told about the work before it comes first, anything else after.
  const own = successorExtra(task);
  const added = [task.slice(0, task.length - own.length), text.slice(task.length)];
  if (!own || own === text) return <ExpandableText text={text} className="turn-prompt-text" />;
  return (
    <>
      <ExpandableText text={own} className="turn-prompt-text" />
      <button type="button" className="link-btn" aria-expanded={all} onClick={() => setAll(!all)}>
        {all ? t('Hide what Emberline added') : t('Show what Emberline added')}
      </button>
      {all && (
        <p className="turn-prompt-text turn-prompt-added">
          {added
            .map((part) => part.trim())
            .filter(Boolean)
            .join('\n\n')}
        </p>
      )}
    </>
  );
}

/** Only what failed, under the message it belongs to, each with its output open. */
export function FailedSteps({ failed }: { failed: { turn: TimelineTurn; steps: TimelineStep[] }[] }) {
  return failed.map(({ turn, steps }) => (
    <section key={turn.id} className="turn turn-failed-steps" aria-label={t('Failed steps')}>
      {turn.prompt && <p className="muted">{clip(withoutProjectSummary(turn.prompt) || turn.prompt)}</p>}
      {steps.map((step) => (
        <div key={step.id} className="turn-check">
          <p>
            <strong className="turn-failed">{stepWord(step)}</strong> <code>{step.text}</code>
          </p>
          {step.output ? (
            <pre tabIndex={0}>{step.output}</pre>
          ) : (
            <p className="muted">{t('It left no output.')}</p>
          )}
        </div>
      ))}
    </section>
  ));
}

/** The first line of a message, enough to know which one it was. */
const clip = (text: string) => {
  const line = text.trim().split('\n')[0]!;
  return line.length > 120 ? `${line.slice(0, 119)}…` : line;
};

/** One message to the agent and everything that came of it. */
export const TurnCard = memo(function TurnCard({
  runId,
  turn,
  active,
  onBranch,
}: {
  runId: string;
  turn: TimelineTurn;
  /** The agent is on it now. */
  active: boolean;
  /** Another try from this answer; left out where there can be none. */
  onBranch: ((turn: TimelineTurn) => void) | undefined;
}) {
  const checks = turnChecks(turn);
  const more = turn.files.length - FILES_NAMED;
  return (
    <article className="turn">
      {turn.prompt && (
        <div className="turn-prompt">
          {isEmberlineRequest(turn.prompt) ? (
            <span className="turn-prompt-from">{t('Emberline asked the agent')}</span>
          ) : (
            <span className="sr-only">{t('You:')} </span>
          )}
          <Prompt text={turn.prompt} />
        </div>
      )}
      {(turn.steps.length > 0 || active) && (
        <details className="turn-steps">
          <summary>
            {active && <StatusMark kind="working" />}
            {active ? <WorkingLine turn={turn} /> : turnLine(turn, false, 0)}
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
      {active && <LiveSteps turn={turn} />}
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
      {turn.plan && (
        <section className="turn-plan" aria-label={t('Plan')}>
          <Markdown text={turn.plan} />
        </section>
      )}
      {turn.answer && <Markdown text={turn.answer} />}
      {turn.error && (
        <p className="turn-failed turn-error" role="note">
          {turn.error}
        </p>
      )}
      {(checks.some((c) => !c.failed) || turn.files.length > 0 || onBranch) && (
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
          {onBranch && (
            <button type="button" className="link-btn turn-branch" onClick={() => onBranch(turn)}>
              <GitBranch className="icon" aria-hidden />
              {t('Branch from here')}
            </button>
          )}
        </p>
      )}
    </article>
  );
});
