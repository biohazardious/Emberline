import { NEEDS_PERSON_INPUT, type Run, type RunRecovery, type RecoverySuggestion } from '@emberline/protocol';
import { runPath } from './projectPaths';
import { language, t, tServer } from './i18n';

/** Pure helpers of the held-run recovery block (components/HoldRecovery.tsx). */

/** Recovery is offered for held runs and for runs whose completion was blocked. */
export const recoveryApplies = (run: Pick<Run, 'attention'>): boolean =>
  run.attention?.reason === 'held' || run.attention?.reason === 'blocked';

/**
 * What the Answer box starts with for a prompt suggestion: nothing for one that asks the person
 * (the dialog shows the question), else the suggested prompt.
 */
export const initialAnswerText = (s: RecoverySuggestion): string =>
  NEEDS_PERSON_INPUT.has(s.id) ? '' : (s.prompt ?? '');

/** Where a recovery prompt went, as a short note. */
export const deliveryNote = (delivery: 'session' | 'successor'): string =>
  delivery === 'session' ? t('Sent to the agent') : t('Continuing in a new run on the same branch');

const NO_PROMPT = t("This run can't take a prompt any more. Start a new run or discard the ticket.");
const STOPPED = t("This run was stopped, so it can't take a prompt. Start a new run or discard the ticket.");
/** Core's `agent_removed` refusal: an old run on Gemini CLI, which Emberline no longer runs. */
export const AGENT_REMOVED_TEXT = t('Gemini CLI is no longer supported. Hand this run off to another agent.');

/** Plain text for a `/recover` refusal; other codes (route checks) keep the server's message. */
export function recoverErrorText(code: string, message: string): string {
  switch (code) {
    case 'not_held':
      return t('This ticket is no longer held.');
    case 'run_busy':
      return t('The agent is working; try again when it stops.');
    case 'worktree_missing':
      return t("This run's worktree was removed; start a new run.");
    case 'run_stopped_by_you':
      return STOPPED;
    case 'no_session':
      return NO_PROMPT;
    case 'agent_removed':
      return AGENT_REMOVED_TEXT;
    default:
      // Route checks (the successor's lane is out of quota, its agent needs Autonomous mode), a prompt
      // too long to go with a successor's handoff context and a one-shot agent still closing its
      // session explain themselves; any other code is "cannot deliver".
      return MESSAGE_CODES.has(code) && message ? message : NO_PROMPT;
  }
}
const MESSAGE_CODES: ReadonlySet<string> = new Set([
  'lane_exhausted',
  'headless_needs_auto',
  'prompt_too_long',
  'session_closing',
]);

/** The API sends a lowercase fragment: first letter up, one final stop. */
export function sentenceCase(text: string): string {
  const said = text.trim();
  if (!said) return said;
  const up = said[0]!.toLocaleUpperCase(language) + said.slice(1);
  return /[.!?]$/.test(up) ? up : `${up}.`;
}

/**
 * The confirm step of a discard suggestion, in its own words ("Close as not needed", "Discard this
 * work"); its detail, shown beside it, says what happens to the ticket and the branch.
 */
export function discardConfirm(s: Pick<RecoverySuggestion, 'label'>): { question: string; confirm: string } {
  const label = tServer(s.label.trim());
  return {
    question: `${label}?`,
    confirm: t('Yes, {label}', { label: `${label.charAt(0).toLocaleLowerCase(language)}${label.slice(1)}` }),
  };
}

export interface ConflictHoldFallback {
  conflicts: string[];
  mainBranch?: string;
  ticketKey?: string | null;
}

function shellWord(value: string): string {
  return /^[\w@%+=:,./-]+$/.test(value) ? value : `'${value.replace(/'/g, `'\\''`)}'`;
}

export function shortFileList(files: readonly string[]): string {
  return files.length > 3
    ? t('{files} and {count} more', { files: files.slice(0, 3).join(', '), count: files.length - 3 })
    : files.join(', ');
}

/** Link target for core's in-flight `wait_for_agent` / `wait_for_resolver` recovery items, or null. */
export function waitSuggestionHref(
  s: Pick<RecoverySuggestion, 'id'>,
  run: Pick<Run, 'id' | 'handedOffTo'>,
  resolverRunId?: string | null,
): string | null {
  if (s.id === 'wait_for_agent') return runPath(run.id);
  if (s.id === 'wait_for_resolver') {
    const target = resolverRunId?.trim() || run.handedOffTo?.trim() || null;
    return target ? runPath(target) : null;
  }
  return null;
}

/** Client-side Hold Recovery suggestions when a person-initiated merge hits a manual conflict on an unheld run. */
export function buildManualConflictRecovery(
  run: Pick<Run, 'endedAt' | 'cancelled' | 'resumable' | 'worktreePath'>,
  fallback: ConflictHoldFallback,
): RunRecovery {
  const mainBranch = fallback.mainBranch?.trim() || 'main';
  const files = fallback.conflicts;
  const canDeliver = Boolean(run.worktreePath && ((!run.endedAt && !run.cancelled) || run.resumable));
  const count = files.length;
  const plural = `${count} ${count === 1 ? 'conflict' : 'conflicts'}`;
  const main = shellWord(mainBranch);
  const commands = run.worktreePath
    ? [
        `git -C ${shellWord(run.worktreePath)} merge ${main}`,
        `git -C ${shellWord(run.worktreePath)} add -A`,
        `git -C ${shellWord(run.worktreePath)} commit --no-edit`,
      ]
    : [];

  return {
    hold: 'merge_failed',
    label: t('Merge failed'),
    why: t('the merge into {mainBranch} conflicted: {shortFileList}', {
      mainBranch,
      shortFileList: shortFileList(files),
    }),
    delivery: canDeliver ? 'session' : 'none',
    suggestions: [
      {
        id: 'resolve_conflicts',
        kind: 'prompt',
        label: t('Resolve and merge'),
        detail: t('Ask the agent to merge {mainBranch} and resolve {plural}.', { mainBranch, plural }),
        prompt: `Merge ${mainBranch} into your branch (git merge ${mainBranch}), resolve the conflicts in: ${files.join(', ')} keeping the intent of both changes, run the project's checks, commit, and finish.`,
        files,
        commands: [],
      },
      {
        id: 'discard',
        kind: 'discard',
        label: t('Discard this work'),
        detail: t('Move {ticketKey} to Done without merging; the branch is kept until the next cleanup.', {
          ticketKey: fallback.ticketKey ?? t('the ticket'),
        }),
        prompt: null,
        files: [],
        commands: [],
      },
      {
        id: 'resolve_by_hand',
        kind: 'manual',
        label: t('Resolve by hand'),
        detail: t(
          "Merge {mainBranch} into the run's branch in its worktree, fix the conflicts, then commit.",
          { mainBranch },
        ),
        prompt: null,
        files,
        commands,
      },
    ],
  };
}
