/**
 * Run notes by which the completion pipeline left a ticket in Review for a person: a later
 * dispatch must not merge it behind the gate's back. Tickets read them back, so event pruning
 * keeps them (runs/service.ts spreads this list into its protected kinds).
 */
export const HOLD_EVENTS: readonly string[] = [
  'merge_failed',
  'secret_guard_blocked',
  'slop_guard_blocked',
  'critic_blocked',
  'build_gate_error',
  'build_gate_failed',
  // The project has no build, lint or test for the code this run changed: a person merges it.
  'build_unchecked',
  // The checks passed, and the branch could not be pushed or its pull request not opened.
  'pull_request_failed',
  // Held while the agent answers the completion nudge (like build_gate_failed while it fixes the build).
  'completion_nudged',
  'completion_missing',
  'completion_blocked',
  // Open blocking review comments: the person decides (no prompt to the agent).
  'review_blocked',
  // The run changed nothing and did not say why: the person decides (no prompt to the agent).
  'no_changes',
  // A check of the app in the browser found problems, could not test it, or ended without a result.
  'browser_check',
  // The plan for a group of projects waits for a person's yes, or none came out of the agent's work.
  'group_plan_ready',
  'group_plan_missing',
  // The first start after an upgrade could not tell whether the run's checks finished (TicketService.holdUpgradeCandidates).
  'pipeline_interrupted',
];
/**
 * Run notes that end an earlier hold (TicketService.stillHeld): the work was merged (by the
 * pipeline, or by a person through sync-worktree: `merged_by_person`, or on the Git server: `pr_merged`), or the completion gate
 * accepted the agent's signal. `review_unblocked` is different: it only lifts an earlier
 * `review_blocked` (hold-outcome's withoutUnblocked), never another hold. Not holds, and not pipeline outcomes: only `merged_to_main` counts
 * as "merged" for a dispatch's Review finalization. `ticket_removed` (a person deleted the run's
 * ticket) and `group_plan_decided` (a person added a plan's tasks or dismissed it) end whatever hold
 * the run had: nothing is left to review. Protected from pruning.
 */
export const HOLD_ENDING_EVENTS: readonly string[] = [
  'merged_to_main',
  'merged_by_person',
  'pr_merged',
  'completion_accepted',
  'review_unblocked',
  'ticket_removed',
  'group_plan_decided',
];

/**
 * A person had a held run's checks run again on its work as it is: it lifts the build holds before it
 * in the same turn, and the pass it starts holds the run anew when they still fail. A later turn still
 * counts the run as held work (hold-outcome's stillHeld leaves it out). Protected from pruning.
 */
export const CHECKS_RERUN_EVENT = 'checks_rerun';

/**
 * A finished run's checks could not run or were cut off (never: they failed), and the pass is made
 * again by itself at `retryAt`. No hold: nothing waits for a person. Counted per turn, so protected
 * from pruning.
 */
export const CHECKS_RETRY_EVENT = 'checks_retry';
