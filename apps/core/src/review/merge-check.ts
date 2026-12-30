import { existsSync } from 'node:fs';
import path from 'node:path';
import type {
  CrossCriticResult,
  MergeCheckResult,
  MergeReason,
  Run,
  RunMergeCheck,
  SlopAuditReport,
} from '@emberline/protocol';
import { and, desc, eq, gt, inArray } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { projects, runEvents } from '../db/schema.js';
import { probeMerge } from '../factory/merge-probe.js';
import { mainWorkspaceBranch, snapshotRunOutput } from '../factory/merge.js';
import {
  auditWorktreeSlop,
  effectiveFactorySettings,
  getSavedCrossCriticResult,
} from '../factory/service.js';
import { BUILD_CHECKED_EVENT, buildGateRequest, fixCheckOf } from '../runs/gates.js';
import { latestDoneEventId } from '../runs/hold-outcome.js';
import { mergeLine } from '../git-page/merge-line.js';
import type { RunService } from '../runs/service.js';
import { openBlockingCount, openCarriedBlocking } from './blocking.js';

/** Everything the verdict is made of. */
export interface MergeFacts {
  run: Pick<Run, 'state' | 'status' | 'attention' | 'cancelled' | 'predecessorRunId'> &
    Partial<Pick<Run, 'contender'>>;
  target: string;
  repository: boolean;
  worktree: boolean;
  setAside: boolean;
  /** Its merge was undone in the target. */
  undone: boolean;
  /** Files that differ from the target; null when it could not be told. */
  changed: boolean | null;
  merged: boolean;
  /** Files that conflict with the target now; null when the trial merge could not run. */
  conflicts: readonly string[] | null;
  /** Unresolved blocking comments on the run and the runs it took over from. */
  comments: number;
  carried: { count: number; fromRun: string | null } | null;
  /** Leaked secrets the guard counts; 0 when it is off. */
  secrets: number;
}

/** Not finished: nothing of it can be merged, whatever else is true. */
const UNFINISHED = new Set(['queued', 'starting', 'working', 'waiting_input', 'rate_limited']);

function activeReason(run: MergeFacts['run']): MergeReason | null {
  const { reason } = run.status;
  if (UNFINISHED.has(run.state)) {
    if (reason === 'question' || reason === 'permission')
      return { code: 'question', text: 'The agent waits for your answer.' };
    if (run.status.kind === 'waiting')
      return {
        code: 'waiting',
        text: run.state === 'queued' ? 'The run has not started yet.' : 'The run is waiting to go on.',
      };
    return { code: 'running', text: 'The agent is still working.' };
  }
  return reason === 'checks' ? { code: 'checks_running', text: 'The checks are still running.' } : null;
}

/**
 * Whether a run can be merged, and if not, why. Pure. The merge route itself refuses an unfinished run
 * and open blocking comments; every other reason is a person's to weigh.
 */
export function decideMerge(facts: MergeFacts): Pick<RunMergeCheck, 'state' | 'reasons' | 'canForce'> {
  const { run, target } = facts;
  const no = (state: RunMergeCheck['state'], reasons: MergeReason[], canForce = false) => ({
    state,
    reasons,
    canForce,
  });

  const active = activeReason(run);
  if (active) return no('active', [active]);
  if (run.status.reason === 'not_kept')
    return no('blocked', [
      { code: 'not_kept', text: "The other agent's result was kept, so this one was removed." },
    ]);
  if (run.contender)
    return no('blocked', [
      {
        code: 'compare',
        text: 'Two agents worked on this task. Keep one of the two results first; only that one can be merged.',
      },
    ]);
  if (facts.undone)
    return no('blocked', [
      { code: 'undone', text: `Its merge into ${target} was undone, so its work is not there any more.` },
    ]);
  if (facts.merged) return no('merged', []);
  if (!facts.repository)
    return no('blocked', [
      { code: 'no_repository', text: 'This project is not a git repository, so there is nothing to merge.' },
    ]);
  if (facts.setAside)
    return no('blocked', [
      { code: 'set_aside', text: 'Match origin replaced the history this work is based on.' },
    ]);
  if (!facts.worktree)
    return no('blocked', [
      { code: 'worktree_missing', text: 'The working copy of this run is gone, and its work is not merged.' },
    ]);
  if (facts.changed === false) return no('empty', []);

  const reasons: MergeReason[] = [];
  const conflicts = facts.conflicts ?? [];
  const files = conflicts.length;
  if (conflicts.length > 0)
    reasons.push({
      code: 'conflict',
      text:
        files === 1
          ? `It conflicts with ${target} in ${files} file.`
          : `It conflicts with ${target} in ${files} files.`,
      files: [...conflicts],
    });
  const own = Math.max(0, facts.comments - (facts.carried?.count ?? 0));
  if (own > 0)
    reasons.push({
      code: 'comments',
      text: own === 1 ? `${own} blocking comment is open.` : `${own} blocking comments are open.`,
    });
  if (facts.carried) {
    const { count, fromRun } = facts.carried;
    reasons.push({
      code: 'carried_comments',
      text:
        count === 1
          ? `Check that ${count} blocking comment from the previous attempt was addressed.`
          : `Check that ${count} blocking comments from the previous attempt were addressed.`,
      runId: fromRun,
    });
  }
  const { secrets } = facts;
  if (secrets > 0)
    reasons.push({
      code: 'secret',
      text:
        secrets === 1
          ? `${secrets} secret found in the changes.`
          : `${secrets} secrets found in the changes.`,
    });

  const held = run.attention;
  if (held?.reason === 'blocked')
    reasons.push({
      code: 'held',
      text: held.detail ? `The agent is blocked: ${held.detail}` : 'The agent is blocked.',
    });
  else if (held?.reason === 'held' && held.detail && !coveredByReason(held.detail, reasons))
    reasons.push({ code: 'held', text: `${held.detail}.` });
  if (run.state === 'failed')
    reasons.push({ code: 'failed', text: 'The run failed, so its work may not be complete.' });
  else if (run.cancelled)
    reasons.push({ code: 'stopped', text: 'The run was stopped, so its work may not be complete.' });

  if (reasons.length === 0) return no('ready', []);
  // A conflict needs a resolution, not a decision.
  return no('blocked', reasons, conflicts.length === 0);
}

/** A hold that says the same as a reason read from the work itself; the live one is told instead. */
function coveredByReason(label: string, reasons: MergeReason[]): boolean {
  const has = (code: MergeReason['code']) => reasons.some((r) => r.code === code);
  switch (label) {
    // Whether these still hold is read from the work, so a stale label never blocks.
    case 'Blocking review comments':
      return true;
    case 'Merge failed':
      return has('conflict');
    case 'Secret found in the diff':
      return has('secret');
    default:
      return false;
  }
}

interface BuildOutcome {
  type: string;
  payload: unknown;
}

function buildCheck(on: boolean, last: BuildOutcome | null): MergeCheckResult {
  const make = (
    state: MergeCheckResult['state'],
    summary: string,
    output: string | null = null,
    fixPrompt: string | null = null,
  ): MergeCheckResult => ({ id: 'build', state, summary, output, fixPrompt });
  if (!last) return on ? make('pending', 'Not run on this work') : make('off', 'Switched off');
  const payload = (last.payload ?? {}) as { ran?: unknown; output?: unknown; message?: unknown };
  const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value : null);
  if (last.type === 'build_gate_failed') {
    const output = text(payload.output);
    return make('failed', 'Failed', output, output && buildGateRequest(fixCheckOf(last.payload), output));
  }
  if (last.type === 'build_gate_error') return make('failed', 'Could not run', text(payload.message));
  return payload.ran === false
    ? make('off', 'Nothing was checked: this project has no build, lint or test command')
    : make('passed', 'Passed');
}

function auditChecks(
  audit: SlopAuditReport | null,
  on: { secretGuardGate: boolean; antiSlopGate: boolean },
): MergeCheckResult[] {
  const make = (
    id: 'secrets' | 'hygiene',
    state: MergeCheckResult['state'],
    summary: string,
    issues: SlopAuditReport['issues'] = [],
  ): MergeCheckResult => ({
    id,
    state,
    summary,
    output: issues.map((i) => `${i.file}:${i.line}: ${i.message}`).join('\n') || null,
    fixPrompt: state === 'failed' ? (audit?.autoFixPrompt ?? null) : null,
  });
  const secrets = audit?.issues.filter((i) => i.category === 'secret_leak') ?? [];
  const other = audit?.issues.filter((i) => i.category !== 'secret_leak') ?? [];
  const secretCheck = () => {
    if (!on.secretGuardGate) return make('secrets', 'off', 'Switched off');
    if (!audit) return make('secrets', 'pending', 'Could not be checked');
    if (audit.secretGuardPassed) return make('secrets', 'passed', 'None found');
    const n = audit.secretLeakCount;
    return make('secrets', 'failed', n === 1 ? `${n} secret found` : `${n} secrets found`, secrets);
  };
  const hygieneCheck = () => {
    if (!on.antiSlopGate) return make('hygiene', 'off', 'Switched off');
    if (!audit) return make('hygiene', 'pending', 'Could not be checked');
    if (other.length === 0) return make('hygiene', 'passed', 'Nothing found');
    // The audit's own bar, without what the secret guard already says.
    const failed = !audit.passed && (audit.secretGuardPassed || other.some((i) => i.severity === 'error'));
    const n = other.length;
    return make('hygiene', failed ? 'failed' : 'passed', n === 1 ? `${n} finding` : `${n} findings`, other);
  };
  return [secretCheck(), hygieneCheck()];
}

function criticCheck(on: boolean, saved: CrossCriticResult | null): MergeCheckResult | null {
  if (!saved)
    return on
      ? { id: 'critic', state: 'pending', summary: 'Not run on this work', output: null, fixPrompt: null }
      : null;
  if (saved.verdict === 'PASS' && saved.reviewFailed)
    return {
      id: 'critic',
      state: 'pending',
      summary: 'Could not be checked',
      output: saved.summary,
      fixPrompt: null,
    };
  return {
    id: 'critic',
    state: saved.verdict === 'PASS' ? 'passed' : 'failed',
    summary: saved.verdict === 'PASS' ? 'No changes asked for' : 'Asks for changes',
    output:
      [
        saved.summary,
        ...saved.issues.map((i) => `${i.file ? `${i.file}: ` : ''}${i.description} ${i.fixRecommendation}`),
      ].join('\n') || null,
    fixPrompt: saved.verdict === 'PASS' ? null : saved.followUpPrompt,
  };
}

/** Answers "can I merge this, and if not, why?" for one run, from its state, its review and its work. */
export class MergeCheckService {
  constructor(
    private readonly db: Db,
    private readonly runs: RunService,
    /** What closes a prompt that asks the run for more work (see ReviewServiceOptions). */
    private readonly completionHint: (run: Run) => string = () => '',
  ) {}

  async get(runId: string): Promise<RunMergeCheck> {
    const run = this.runs.getRun(runId);
    const project = this.db.select().from(projects).where(eq(projects.id, run.projectId)).get();
    const settings = effectiveFactorySettings(this.db, run.projectId);
    const target =
      (project && (await mainWorkspaceBranch(project.path).catch(() => null))) ??
      project?.defaultBranch ??
      'main';

    const worktree = Boolean(run.worktreePath) && existsSync(path.join(run.worktreePath, '.git'));
    const repository = Boolean(project && existsSync(path.join(project.path, '.git')));
    const ownBranch = worktree && project !== undefined && run.worktreePath !== project.path;
    const summary = worktree ? await this.runs.diff(runId, 'branch').catch(() => null) : null;
    const changed = summary ? summary.files.length > 0 : null;
    const active = activeReason(run) !== null;

    // The trial merge and the audit look at finished work only: a running agent changes it under them.
    const [conflicts, audit, critic] =
      worktree && !active && changed
        ? await Promise.all([
            ownBranch ? this.conflicts(project.path, target, run.worktreePath) : null,
            auditWorktreeSlop({ runId, workspacePath: run.worktreePath }).catch(() => null),
            getSavedCrossCriticResult(run.worktreePath, runId),
          ])
        : [null, null, null];

    const line =
      project && repository ? await mergeLine(this.db, project.path, runId).catch(() => null) : null;
    const mergedBefore = this.runs.get(runId).mergedIntoMain;
    const verdict = decideMerge({
      run,
      target,
      repository,
      worktree,
      setAside: this.runs.wasSetAside(runId),
      undone: line?.action === 'restore',
      changed,
      // Merged once, and the branch holds nothing the target lacks (a later turn's work is not merged).
      merged: mergedBefore === true && changed !== true,
      conflicts,
      comments: openBlockingCount(this.db, runId),
      carried: openCarriedBlocking(this.db, runId),
      secrets: settings.secretGuardGate && audit ? audit.secretLeakCount : 0,
    });

    const checks: MergeCheckResult[] = [];
    if (!active && changed) {
      checks.push(buildCheck(settings.selfHealingBuildGate, this.buildOutcome(runId)));
      checks.push(...auditChecks(audit, settings));
      const reviewed = criticCheck(settings.crossProviderCritic, critic);
      if (reviewed) checks.push(reviewed);
      if (conflicts) {
        const n = conflicts.length;
        checks.push({
          id: 'conflicts',
          state: n > 0 ? 'failed' : 'passed',
          summary: n === 0 ? 'None' : n === 1 ? `${n} file` : `${n} files`,
          output: n > 0 ? conflicts.join('\n') : null,
          fixPrompt: null,
        });
      }
    }
    return {
      runId,
      target,
      ...verdict,
      undo: active ? null : (line?.action ?? null),
      checks: checks.map((c) =>
        c.fixPrompt ? { ...c, fixPrompt: `${c.fixPrompt}${this.completionHint(run)}` } : c,
      ),
      reviewedAt: this.runs.reviewed(runId)?.at.toISOString() ?? null,
    };
  }

  /** The files a merge would conflict in, uncommitted work included; null when it could not be tried. */
  private async conflicts(mainPath: string, target: string, worktreePath: string): Promise<string[] | null> {
    try {
      const probe = await probeMerge(mainPath, target, await snapshotRunOutput(worktreePath));
      return probe.ok ? probe.conflicts.map((c) => c.path) : null;
    } catch {
      return null;
    }
  }

  /** What the build gate said about the run's latest turn. */
  private buildOutcome(runId: string): BuildOutcome | null {
    const done = latestDoneEventId(this.db, runId);
    if (done === undefined) return null;
    return (
      this.db
        .select({ type: runEvents.type, payload: runEvents.payload })
        .from(runEvents)
        .where(
          and(
            eq(runEvents.runId, runId),
            gt(runEvents.id, done),
            inArray(runEvents.type, [BUILD_CHECKED_EVENT, 'build_gate_failed', 'build_gate_error']),
          ),
        )
        .orderBy(desc(runEvents.id))
        .limit(1)
        .get() ?? null
    );
  }
}
