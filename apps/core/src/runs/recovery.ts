import { holdLabelOf, type RecoverySuggestion, type RunRecovery, worktreeCheckOf } from '@emberline/protocol';
import type { MergeProbeResult } from '../factory/merge-probe.js';
import { failureLine } from '../factory/failure-output.js';
import { conflictResolutionPrompt } from '../factory/merge.js';

/** What one held run's recovery is built from; gathered by RecoveryService. */
export interface RecoveryInput {
  /** The hold note a person has to look at (currentHold). */
  hold: { type: string; payload: Record<string, unknown> | null };
  ticketKey: string | null;
  /** The branch runs merge into (the main workspace's checkout). */
  mainBranch: string;
  worktreePath: string;
  /** Fresh dry run of the run's branch against main (merge holds only); null when not probed. */
  probe: MergeProbeResult | null;
  /** Another ticket that added most of the add/add conflicts; `of` = all conflicts now. */
  superseding: { key: string; files: number; of: number; done: boolean } | null;
  /** Tickets whose commits moved main under the branch (merge holds only), newest first; empty when unknown. */
  movedBy: string[];
  /** Open blocking review comments, one line each (review holds only). */
  reviewComments: string[];
  /** Appended to every prompt: the completion reminder for an agent with the tool, else '' (it cannot signal completion). */
  completionReminder: string;
  /**
   * An automatic conflict resolution under way since the hold (merge holds only): the run's own
   * agent was asked, or a resolver run on the branch works on it. Null when none is.
   */
  resolving?: ConflictInFlight | null;
  /** The files a check of the app changed and main does not have (browser_check holds only). */
  changedFiles?: string[];
}

/** Who resolves a held run's merge conflict right now (conflict-ladder.ts). */
export type ConflictInFlight = { by: 'agent' } | { by: 'resolver'; runId: string };

type Recovery = Omit<RunRecovery, 'delivery'>;

/** What an agent that only planned is told when a person lets it do the work. */
export const START_WORK =
  "The plan is accepted. You may change files and run commands now, which you could not do before in this session. Do the work the ticket asks for as you planned it, run the project's checks, commit, and finish.";

/** Files named in a why line before "and N more". */
const WHY_FILES = 3;

const suggestion = (
  s: Pick<RecoverySuggestion, 'id' | 'kind' | 'label'> & Partial<RecoverySuggestion>,
): RecoverySuggestion => ({
  detail: null,
  prompt: null,
  files: [],
  commands: [],
  ...s,
});

const text = (payload: Record<string, unknown> | null, key: string): string | null => {
  const value = payload?.[key];
  return typeof value === 'string' && value.trim() ? value.trim() : null;
};

const strings = (payload: Record<string, unknown> | null, key: string): string[] => {
  const value = payload?.[key];
  return Array.isArray(value)
    ? value.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    : [];
};

const count = (payload: Record<string, unknown> | null, key: string): number | null => {
  const value = payload?.[key];
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
};

const lastLine = (output: string): string | null =>
  output
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .at(-1) ?? null;

const fileList = (files: string[]): string =>
  files.length > WHY_FILES
    ? `${files.slice(0, WHY_FILES).join(', ')} and ${files.length - WHY_FILES} more`
    : files.join(', ');

/** Ticket keys as one phrase: one, `A, B`, or `A, B and N more`. */
const movedByList = (keys: string[]): string =>
  keys.length > 2 ? `${keys.slice(0, 2).join(', ')} and ${keys.length - 2} more` : keys.join(', ');

/** A git failure as people read it: its last line, without the command line and git's `fatal:` prefix. */
const gitMessage = (error: string): string =>
  (lastLine(error) ?? error).replace(/^.*\bexited with code \d+: /, '').replace(/^(fatal|error): /, '');

/**
 * Why a merge failed when it was not a conflict, from its note's summary: the git error inside
 * "Could not merge … (<reason>); it was left unchanged." or a thrown git error. Null for a
 * conflict (the note lists them) or a note without a summary.
 */
const mergeFailureReason = (payload: Record<string, unknown> | null): string | null => {
  const summary = text(payload, 'summary');
  if (!summary || strings(payload, 'conflicts').length > 0) return null;
  const refused =
    /^Could not merge .+? into the main workspace \((.*)\)(?:; it was left unchanged\.|, and undoing it failed: .*)$/s.exec(
      summary,
    );
  return gitMessage(refused ? refused[1]! : summary);
};

/** A path as one shell word, so the command copies as is. */
const shellWord = (value: string): string =>
  /^[\w@%+=:,./-]+$/.test(value) ? value : `'${value.replace(/'/g, `'\\''`)}'`;

function discard(ticketKey: string | null, detail?: string, label = 'Discard this work'): RecoverySuggestion {
  return suggestion({
    id: 'discard',
    kind: 'discard',
    label,
    detail:
      detail ??
      `Move ${ticketKey ?? 'the ticket'} to Done without merging; the branch is kept until the next cleanup.`,
  });
}

/** The person's Merge now: with nothing to merge it moves the ticket to Done. */
const markDone = (ticketKey: string | null): RecoverySuggestion =>
  suggestion({
    id: 'merge_now',
    kind: 'merge',
    label: 'Mark done anyway',
    detail: `Move ${ticketKey ?? 'the ticket'} to Done as finished. There is nothing to merge.`,
  });

const openReview = (): RecoverySuggestion =>
  suggestion({
    id: 'open_review',
    kind: 'open_review',
    label: 'Open review',
    detail: 'Look at the changes and decide there.',
  });

/** What a person can do while an automatic resolution runs: wait for it (first), or take over. */
function resolutionInFlight(
  input: RecoveryInput,
  resolving: ConflictInFlight,
  body: { why: string; suggestions: RecoverySuggestion[] },
): { why: string; suggestions: RecoverySuggestion[] } {
  const { mainBranch } = input;
  const wait =
    resolving.by === 'resolver'
      ? suggestion({
          id: 'wait_for_resolver',
          kind: 'manual',
          label: `Wait for resolver run ${resolving.runId.slice(0, 8)}`,
          detail: `It merges ${mainBranch} into the branch and resolves the conflicts; its finish merges ${input.ticketKey ?? 'the ticket'} and moves it to Done.`,
        })
      : suggestion({
          id: 'wait_for_agent',
          kind: 'manual',
          label: 'Wait for the agent',
          detail: `It was asked to merge ${mainBranch} and resolve the conflicts; its next finish merges the work.`,
        });
  return {
    why:
      resolving.by === 'resolver'
        ? `${body.why}; resolver run ${resolving.runId.slice(0, 8)} is resolving it now`
        : `${body.why}; the agent is resolving it now`,
    suggestions: [wait, ...body.suggestions.filter((s) => s.id !== 'resolve_conflicts')],
  };
}

function mergeFailed(input: RecoveryInput): { why: string; suggestions: RecoverySuggestion[] } {
  const body = mergeFailedBody(input);
  // A branch that merges cleanly now needs nobody to resolve anything.
  if (!input.resolving || body.suggestions[0]?.kind === 'merge') return body;
  return resolutionInFlight(input, input.resolving, body);
}

function mergeFailedBody(input: RecoveryInput): { why: string; suggestions: RecoverySuggestion[] } {
  const { mainBranch, probe, ticketKey } = input;
  const main = shellWord(mainBranch);
  const manual = (files: string[]) =>
    suggestion({
      id: 'resolve_by_hand',
      kind: 'manual',
      label: 'Resolve by hand',
      detail: `Merge ${mainBranch} into the run's branch in its worktree, fix the conflicts, then commit.`,
      files,
      commands: [
        `git -C ${shellWord(input.worktreePath)} merge ${main}`,
        `git -C ${shellWord(input.worktreePath)} add -A`,
        `git -C ${shellWord(input.worktreePath)} commit --no-edit`,
      ],
    });
  const resolve = (files: string[]) =>
    suggestion({
      id: 'resolve_conflicts',
      kind: 'prompt',
      label: 'Resolve conflicts',
      detail:
        files.length === 1
          ? `Ask the agent to merge ${mainBranch} and resolve ${files.length} conflict.`
          : files.length > 0
            ? `Ask the agent to merge ${mainBranch} and resolve ${files.length} conflicts.`
            : `Ask the agent to merge ${mainBranch} and resolve the conflicts.`,
      prompt:
        (files.length > 0
          ? conflictResolutionPrompt(mainBranch, files)
          : `Merge ${mainBranch} into your branch (git merge ${mainBranch}), resolve every conflict keeping the intent of both changes, run the project's checks, commit, and finish.`) +
        input.completionReminder,
      files,
    });

  // The merge failed for another reason than conflicts (a file it could not write, a lock): a clean
  // comparison says nothing about it, so the why is git's reason and the merge is tried again.
  const failure = mergeFailureReason(input.hold.payload);
  if (failure && !(probe?.ok && probe.conflicts.length > 0)) {
    return {
      why: `the merge into ${mainBranch} failed: ${failure}`,
      suggestions: [
        suggestion({
          id: 'merge_now',
          kind: 'merge',
          label: 'Try the merge again',
          detail: /permission denied/i.test(failure)
            ? "A file in the main workspace isn't writable by Emberline's runner, probably because it was changed outside Emberline by another user (such as root). Give it back to the runner's user (uid 1000), then try again."
            : `Fix what stopped the merge, then try again; nothing in ${mainBranch} was changed.`,
        }),
        discard(ticketKey),
      ],
    };
  }

  if (probe?.ok && probe.conflicts.length === 0) {
    return {
      why: `the branch merges cleanly into ${mainBranch} now`,
      suggestions: [
        suggestion({
          id: 'merge_now',
          kind: 'merge',
          label: 'Merge now',
          detail: `Nothing conflicts with ${mainBranch} any more.`,
        }),
        discard(ticketKey),
      ],
    };
  }

  if (probe?.ok) {
    const files = probe.conflicts.map((c) => c.path);
    const movers = movedByList(input.movedBy);
    const why =
      files.length === 1
        ? `${mainBranch} moved on${movers ? ` (${movers})` : ''} and ${files.length} file now conflicts: ${fileList(files)}`
        : `${mainBranch} moved on${movers ? ` (${movers})` : ''} and ${files.length} files now conflict: ${fileList(files)}`;
    const sup = input.superseding;
    if (sup?.done && sup.files * 2 >= sup.of) {
      return {
        why,
        suggestions: [
          discard(ticketKey, `${sup.key} already added these files (${sup.files} of ${sup.of} conflicts).`),
          resolve(files),
          manual(files),
        ],
      };
    }
    return { why, suggestions: [resolve(files), discard(ticketKey), manual(files)] };
  }

  // Not compared now (the probe failed, or there was nothing to probe): what the merge reported.
  const stored = strings(input.hold.payload, 'conflicts');
  const why = probe
    ? `could not compare with ${mainBranch}: ${gitMessage(probe.error)}`
    : stored.length > 0
      ? `the merge into ${mainBranch} conflicted: ${fileList(stored)}`
      : `the merge into ${mainBranch} failed`;
  return { why, suggestions: [resolve(stored), discard(ticketKey), manual(stored)] };
}

const runChecks = (): RecoverySuggestion =>
  suggestion({
    id: 'run_checks',
    kind: 'run_checks',
    label: 'Run the checks again',
    detail: 'Runs them on this work as it is now. When they pass, the task goes on.',
  });

function buildGate(
  input: RecoveryInput,
  couldNotRun: boolean,
): { why: string; output: string | null; suggestions: RecoverySuggestion[] } {
  const payload = input.hold.payload;
  const output = text(payload, couldNotRun ? 'message' : 'output');
  const last = output ? (couldNotRun ? lastLine(output) : failureLine(output)) : null;
  const prompt = couldNotRun
    ? output
      ? `The project's checks could not run on your branch (${last}). Find out why, fix it, run the checks until they pass, commit, and finish.`
      : "Run the project's checks and fix every failure, including anything that keeps them from running, then commit and finish."
    : output
      ? `The project's checks failed on your branch. Their output ended with:\n\n\`\`\`\n${output}\n\`\`\`\n\nFix every failure, run the checks again until they pass, commit, and finish.`
      : "Run the project's checks and fix every failure, then commit and finish.";
  return {
    output: output && output !== last ? output : null,
    why: couldNotRun
      ? last
        ? `the checks could not run: ${last}`
        : 'the checks could not run'
      : last
        ? `the checks failed: ${last}`
        : 'the checks failed',
    suggestions: [
      suggestion({
        id: 'fix_checks',
        kind: 'prompt',
        label: 'Fix the checks',
        detail: 'Ask the agent to make the checks pass.',
        prompt: prompt + input.completionReminder,
      }),
      runChecks(),
    ],
  };
}

/** What the agent is asked when the run's `.emberline/worktree.yml` does not parse (also the automatic request's text). */
export const worktreeYmlFixPrompt = (errorText: string): string =>
  `[Worktree config check] \`.emberline/worktree.yml\` in your branch is not valid, so Emberline would ignore it:\n\n\`\`\`\n${errorText}\n\`\`\`\n\nFix it (or remove your change) so the file matches the schema, then commit before finishing.`;

/** What the agent is asked when an Auto Bootstrap left `.emberline/worktree.yml` without commands. */
export const WORKTREE_COMMANDS_PROMPT =
  '[Worktree commands] This ticket asks you to write the setup, build, lint and test commands and the preview service for the chosen stack into `.emberline/worktree.yml`, and the file still has none. Add them, make them pass, then commit before finishing.';

/** The worktree config checks hold as a `build_gate_failed` note; null for an ordinary failed build. */
function worktreeConfig(input: RecoveryInput): { why: string; suggestions: RecoverySuggestion[] } | null {
  const payload = input.hold.payload;
  const check = worktreeCheckOf('build_gate_failed', payload);
  if (!check) return null;
  const commands = check === 'worktree_commands';
  const output = text(payload, 'output') ?? '';
  const errorText = output.replace(/^\.emberline\/worktree\.yml is not valid:\n?/, '').trim();
  const first =
    errorText
      .split('\n')
      .map((l) => l.trim())
      .find(Boolean) ?? null;
  return {
    why: commands
      ? 'the bootstrap left .emberline/worktree.yml without setup, build, lint or test commands'
      : `the run's .emberline/worktree.yml is not valid${first ? `: ${first}` : ''}`,
    suggestions: [
      suggestion({
        id: 'fix_worktree_yml',
        kind: 'prompt',
        label: 'Fix the file',
        detail: commands
          ? 'Ask the agent to add the commands.'
          : 'Ask the agent to make .emberline/worktree.yml valid.',
        prompt:
          (commands
            ? WORKTREE_COMMANDS_PROMPT
            : worktreeYmlFixPrompt(errorText || 'The file could not be read.')) + input.completionReminder,
      }),
      openReview(),
      discard(input.ticketKey),
    ],
  };
}

function secretGuard(input: RecoveryInput): { why: string; suggestions: RecoverySuggestion[] } {
  if (input.hold.payload?.unread === true)
    return {
      why: 'the changes are too large or could not be read, so nobody looked for secrets in them; look through them before you merge',
      suggestions: [openReview()],
    };
  const n = count(input.hold.payload, 'secretLeakCount');
  const found = text(input.hold.payload, 'autoFixPrompt');
  const prompt =
    `The secret guard found ${n === 1 ? '1 possible secret' : n ? `${n} possible secrets` : 'possible secrets'} in your branch's changes. ` +
    "Remove them from the branch history of this run, not only from the latest commit (rewrite this run's own commits if needed). " +
    'Read the values from environment variables instead, document placeholders in .env.example, and never commit a .env file. ' +
    "Run the project's checks, commit, and finish." +
    (found ? `\n\nWhat the guard found:\n\n${found}` : '');
  return {
    why:
      n === 1
        ? `${n} possible secret in the diff`
        : n
          ? `${n} possible secrets in the diff`
          : 'possible secrets in the diff',
    suggestions: [
      suggestion({
        id: 'remove_secrets',
        kind: 'prompt',
        label: 'Remove the secrets',
        detail: 'Ask the agent to take them out of the branch.',
        prompt: prompt + input.completionReminder,
      }),
      openReview(),
    ],
  };
}

function completionBlocked(input: RecoveryInput): { why: string; suggestions: RecoverySuggestion[] } {
  const blockers = strings(input.hold.payload, 'blockers');
  const quoted =
    blockers.length > 0
      ? blockers
          .map((b) =>
            b
              .split('\n')
              .map((l) => `> ${l}`)
              .join('\n'),
          )
          .join('\n')
      : '> (no details)';
  return {
    why:
      blockers.length > 0
        ? `the agent reported blockers: ${blockers.join('; ')}`
        : 'the agent reported blockers',
    suggestions: [
      suggestion({
        id: 'answer_blockers',
        kind: 'prompt',
        label: 'Answer the blockers',
        detail: 'Write your answer under the quoted blockers.',
        prompt: `You reported that you are blocked:\n\n${quoted}\n\nMy answer:\n\n\n\nContinue the work with this answer, run the project's checks, commit, and finish.${input.completionReminder}`,
      }),
      discard(input.ticketKey),
    ],
  };
}

function reviewBlocked(input: RecoveryInput): { why: string; suggestions: RecoverySuggestion[] } {
  const n = count(input.hold.payload, 'count') ?? (input.reviewComments.length || null);
  const comments = input.reviewComments.map((c) => `- ${c}`).join('\n');
  const prompt = comments
    ? `These blocking review comments are open on your changes:\n\n${comments}\n\nAddress every one of them, run the project's checks, commit, and finish.`
    : "Address the open blocking review comments on your changes, run the project's checks, commit, and finish.";
  return {
    why:
      n === 1
        ? `${n} blocking review comment is open`
        : n
          ? `${n} blocking review comments are open`
          : 'blocking review comments are open',
    suggestions: [
      openReview(),
      suggestion({
        id: 'address_comments',
        kind: 'prompt',
        label: 'Address the comments',
        detail: 'Ask the agent to work through them.',
        prompt: prompt + input.completionReminder,
      }),
    ],
  };
}

/** What the suggested prompt for a check's findings asks; the note about it (recovery-service.ts) looks for it. */
export const FIX_FINDINGS = 'Fix every one of them and commit.';
const CHECK_AGAIN =
  'Open the app in the browser again, check it, and finish with the `check_result` tool. If it asks you to sign in, get the test account with the `test_account` tool.';
/** Opens the project's test accounts; the web app makes the link from it. */
const ADD_TEST_ACCOUNT = 'add_test_account';

function browserCheck(input: RecoveryInput): { why: string; suggestions: RecoverySuggestion[] } {
  const payload = input.hold.payload;
  const files = input.changedFiles ?? [];
  // With files there is something to merge, so Done is said with or without them.
  const close =
    files.length > 0
      ? [
          {
            ...openReview(),
            detail: `The agent changed ${fileList(files)}. Look at the changes and decide there.`,
          },
          discard(input.ticketKey, undefined, 'Mark done without merging'),
        ]
      : [markDone(input.ticketKey)];
  const summary = text(payload, 'summary');
  const again = (detail: string) =>
    suggestion({
      id: 'check_again',
      kind: 'prompt',
      label: 'Check again',
      detail,
      prompt: `${CHECK_AGAIN} If you can't use the app in a browser, call it with \`not_tested\` and say why.`,
    });
  if (payload?.outcome === 'problems') {
    const findings = strings(payload, 'findings');
    const list = findings.length > 0 ? findings.map((f) => `- ${f}`).join('\n') : (summary ?? '');
    const found = findings.length > 0 ? findings.map((f) => f.replace(/\.$/, '')).join('; ') : summary;
    return {
      why: found ? `the check found problems: ${found}` : 'the check found problems',
      suggestions: [
        suggestion({
          id: 'fix_findings',
          kind: 'prompt',
          label: 'Fix the problems',
          detail: 'Ask the agent to fix them and check the app again.',
          prompt: `Your check of the app found these problems:\n\n${list}\n\n${FIX_FINDINGS} A line that only says what works is no problem: keep it as it is. ${CHECK_AGAIN}`,
        }),
        ...close,
      ],
    };
  }
  if (payload?.outcome === 'left_files')
    return {
      why:
        files.length > 0
          ? 'the check passed, but the agent changed files, which a check should not do'
          : 'the check passed',
      suggestions: close,
    };
  if (payload?.unseen === true)
    return {
      why: 'the agent reported that the check passed, but it never opened the browser',
      suggestions: [again('Ask the agent to open the app this time.'), ...close],
    };
  if (payload?.outcome === 'not_tested' && payload.signInNeeded === true)
    return {
      why: summary
        ? `the agent could not sign in to the app: ${summary}`
        : 'the agent could not sign in to the app',
      suggestions: [
        suggestion({
          id: ADD_TEST_ACCOUNT,
          kind: 'manual',
          label: 'Test accounts',
          detail: 'Save a login the agent can use, then let it check again.',
        }),
        again('Ask the agent to try once more.'),
        close[0]!,
      ],
    };
  if (payload?.outcome === 'not_tested')
    return {
      why: summary ? `the agent could not test the app: ${summary}` : 'the agent could not test the app',
      suggestions: [again('Ask the agent to try once more.'), ...close],
    };
  if (payload?.browser === false)
    return {
      why: 'the agent has no browser tools, so it could not look at the app; hand the task to another agent, or turn Playwright on for its role in Settings',
      suggestions: close,
    };
  return {
    why: 'the agent ended without saying how the check went; its answer may tell more',
    suggestions: [again('Ask the agent to check the app and report the result.'), ...close],
  };
}

/** Why a run is held and at most three ways out, best first. Pure. */
export function buildRecovery(input: RecoveryInput): Recovery {
  const { type, payload } = input.hold;
  const label = holdLabelOf(type, payload);
  const done = (body: {
    why: string;
    output?: string | null;
    suggestions: RecoverySuggestion[];
  }): Recovery => ({
    hold: type,
    label,
    why: body.why,
    ...(body.output ? { output: body.output } : {}),
    suggestions: body.suggestions.slice(0, 3),
  });
  const ask = (id: string, button: string, detail: string, prompt: string) =>
    suggestion({ id, kind: 'prompt', label: button, detail, prompt: prompt + input.completionReminder });

  switch (type) {
    case 'merge_failed':
      return done(mergeFailed(input));
    case 'build_gate_failed':
      return done(worktreeConfig(input) ?? buildGate(input, false));
    case 'build_gate_error':
      return done(buildGate(input, true));
    case 'build_unchecked': {
      const files = strings(payload, 'files');
      // Asking the agent for checks it already named would go round in circles.
      if (payload?.proposed === true)
        return done({
          why: 'this work brings the checks of the project, and they run once it is merged and you approved them in the project settings',
          suggestions: [openReview()],
        });
      return done({
        why:
          files.length > 0
            ? `the project has no build, lint or test for: ${fileList(files)}`
            : 'the project has no build, lint or test for this code',
        suggestions: [
          openReview(),
          ask(
            'add_checks',
            'Add checks',
            'Ask the agent to name the commands that check this project.',
            'Nothing checked your work: Emberline found no build, lint or test command for this project. Add a `checks` section with the build, lint and test commands of this stack to `.emberline/worktree.yml` (keep what the file has), run them until they pass, commit, and finish.',
          ),
        ],
      });
    }
    case 'pull_request_failed':
      return done({
        why: `the checks passed, but the pull request could not be opened: ${gitMessage(text(payload, 'message') ?? '')}`,
        suggestions: [
          {
            ...runChecks(),
            label: 'Try again',
            detail: 'Runs the checks once more, then pushes the branch and opens the pull request.',
          },
          openReview(),
        ],
      });
    case 'critic_blocked':
      if (payload?.unread === true) {
        const reason = text(payload, 'reason');
        return done({
          why: reason
            ? `the review by another agent did not come about: ${gitMessage(reason)}`
            : 'the review by another agent did not come about',
          suggestions: [runChecks(), openReview()],
        });
      }
      return done({
        why: 'the code audit asked for changes',
        suggestions: [
          ask(
            'apply_audit',
            "Apply the audit's request",
            'Ask the agent to address what the code audit found.',
            text(payload, 'followUpPrompt') ??
              "Address the code audit's findings on your branch, run the project's checks, commit, and finish.",
          ),
          openReview(),
        ],
      });
    case 'secret_guard_blocked':
      return done(secretGuard(input));
    case 'slop_guard_blocked':
      return done({
        why: 'the quality guard found problems',
        suggestions: [
          ask(
            'fix_quality',
            'Fix them',
            'Ask the agent to clean up what the quality guard found.',
            text(payload, 'autoFixPrompt') ??
              "Fix the problems the quality guard found in your changes (leftover TODOs, `any` casts, skipped tests, debug output), run the project's checks, commit, and finish.",
          ),
          openReview(),
        ],
      });
    case 'completion_missing':
      return done({
        why: 'the agent stopped without reporting completion',
        suggestions: [
          ask(
            'ask_completion',
            'Ask for completion',
            'Ask the agent to report that it is done, or what blocks it.',
            'You stopped without reporting that the ticket is complete. If the work is done, call the `ticket_complete` tool with a short summary of what you changed. If something blocks you, say what blocks you.',
          ),
        ],
      });
    case 'completion_blocked':
      return done(completionBlocked(input));
    case 'review_blocked':
      return done(reviewBlocked(input));
    case 'no_changes': {
      if (payload?.planOnly === true)
        return done({
          why: 'this task was started as Plan only, so the agent could look at the project but not change it',
          suggestions: [
            suggestion({
              id: 'start_work',
              kind: 'start_work',
              label: 'Start the work',
              detail: 'Lets the agent change files and run commands, and asks it to carry out the plan.',
              prompt: START_WORK + input.completionReminder,
            }),
            suggestion({
              ...markDone(input.ticketKey),
              label: 'Mark done',
              detail: `Move ${input.ticketKey ?? 'the ticket'} to Done, if the plan is all you wanted.`,
            }),
          ],
        });
      // An agent without the completion tool (completionReminder is '') cannot register an explanation:
      // its reply is the explanation, and a person marks the ticket done.
      const canComplete = input.completionReminder !== '';
      return done({
        why: canComplete
          ? 'the agent ended without changing anything or saying what it did'
          : 'the agent ended without changing anything',
        suggestions: [
          ask(
            'do_the_ticket',
            'Do the ticket',
            'Ask the agent to do the work, or to say why none is needed.',
            "The ticket asks for changes, but you made none. Do the work it asks for, run the project's checks, commit, and finish. " +
              (canComplete
                ? 'If the ticket really needs no change, explain why nothing is needed and finish.'
                : 'If the ticket really needs no change, explain why in your reply; a person will mark the ticket done.'),
          ),
          markDone(input.ticketKey),
          discard(
            input.ticketKey,
            `Move ${input.ticketKey ?? 'the ticket'} to Done as not needed. Nothing is merged, and the branch is kept until the next cleanup.`,
            'Close as not needed',
          ),
        ],
      });
    }
    case 'browser_check':
      return done(browserCheck(input));
    case 'group_plan_ready':
      return done({
        why: 'nothing starts before you add its tasks',
        suggestions: [suggestion({ id: 'open_group_plan', kind: 'manual', label: 'Look at the plan' })],
      });
    case 'group_plan_missing': {
      const problem = text(payload, 'problem');
      return done({
        why:
          payload?.groupGone === true
            ? 'the group does not exist any more'
            : problem
              ? `the plan could not be used: ${problem}`
              : 'the agent stopped without a plan',
        suggestions: [
          ask(
            'plan_again',
            'Ask for the plan',
            'Ask the agent to write the plan again.',
            'Write the plan to `.emberline/new-tickets.json` as your task describes, with every task, then stop.',
          ),
          discard(
            input.ticketKey,
            `Move ${input.ticketKey ?? 'the ticket'} to Done as not needed. Nothing is merged, and the branch is kept until the next cleanup.`,
            'Close as not needed',
          ),
        ],
      });
    }
    case 'pipeline_interrupted':
      return done({
        why: "Emberline was updated while this ticket's checks ran, so they did not finish",
        suggestions: [
          ask(
            'run_checks_again',
            'Run the checks again',
            "Ask the agent to finish its turn again; the ticket's checks and merge then run as usual.",
            "Emberline was updated while the checks of your last turn ran, so they did not finish. Run the project's checks, fix anything that fails, commit, and finish.",
          ),
          openReview(),
          discard(input.ticketKey),
        ],
      });
    default:
      return done({ why: 'the ticket is held for a person', suggestions: [openReview()] });
  }
}
