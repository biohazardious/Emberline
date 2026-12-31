/**
 * A pull request's feedback, back to the agent that wrote it. A person sees what failed and what was
 * asked for on the run's page and sends it with one press. A project can do that by itself: core then
 * asks the Git server every few minutes (nothing has to reach this server), sends what is new, pushes the
 * fix, and stops after a few rounds. A project can also have finished work pushed and its pull request
 * opened by itself; the task is Done once that is merged.
 */
import { existsSync } from 'node:fs';
import {
  type ForgePullRequest,
  PR_FEEDBACK_ROUNDS,
  type PrFeedback,
  type PrFeedbackItem,
  type PrFeedbackStop,
  type Run,
  RUN_PROMPT_MAX,
} from '@emberline/protocol';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import type { Db } from '../db/index.js';
import { factoryWorkingBranch } from '../db/project-settings.js';
import { projects, runEvents, runs, tickets } from '../db/schema.js';
import { conflict } from '../errors.js';
import { runCommit } from '../factory/commit-identity.js';
import { SCRATCH_EXCLUDES } from '../factory/merge.js';
import { effectiveFactorySettings } from '../factory/settings.js';
import { KeyedMutex } from '../keyed-mutex.js';
import { assertCommitSecretFree } from '../runs/gates.js';
import { git } from '../runs/git.js';
import { predecessorChain, successorChain } from '../runs/handoff-chain.js';
import { atPrompt } from '../runs/lifecycle.js';
import type { RunService } from '../runs/service.js';
import { type ForgeTarget, RateLimitError } from './issues.js';
import { prFeedbackPrompt } from './pr-feedback-prompt.js';
import { readPrFeedbackSettings } from './pr-settings.js';
import type { ForgeService } from './service.js';

export const PR_FEEDBACK_INTERVAL_MS = 5 * 60_000;
/** Pull requests one pass looks at; the next pass goes on after them. */
const RUNS_PER_PASS = 20;
const EVENTS = [
  'pr_feedback_sent',
  'pr_feedback_pushed',
  'pr_feedback_stopped',
  'pr_feedback_closed',
] as const;

export interface PrFeedbackOptions {
  log?: (message: string, error: unknown) => void;
  now?: () => number;
  /** Appended to what is sent: how the run tells it is finished. */
  completionHint?: (run: Run) => string;
  /** A person let the run go on: before its message is sent. */
  personContinues?: (runId: string) => Promise<void>;
  /**
   * A pull request of a project that opens them by itself was merged on the Git server. False: what was
   * merged is not here yet, so it is asked again at the next look.
   */
  merged?: (run: Run, number: number) => Promise<boolean>;
  /** Tells the person that sending by itself stopped. */
  notify?: (run: Run, number: number, stop: PrFeedbackStop) => void;
}

const PATH_BEFORE_NUMBER = {
  github: 'pull',
  gitlab: '-/merge_requests',
  gitea: 'pulls',
  azure: 'pullrequest',
};

/** Whether the pull request is one of this repository. */
function isOfRepository(
  pr: Pick<ForgePullRequest, 'provider' | 'url' | 'number'>,
  remote: ForgeTarget['remote'],
): boolean {
  const page = `/${PATH_BEFORE_NUMBER[pr.provider]}/`;
  const url = pr.url.toLowerCase();
  if (pr.provider === 'github') return url.startsWith(`${remote.repoWebUrl}${page}`.toLowerCase());
  // A server of one's own may call itself by another name than the project's address does.
  return (
    URL.canParse(url) &&
    new URL(url).pathname.endsWith(`/${remote.repoPath}${page}${pr.number}`.toLowerCase())
  );
}

interface Seen {
  target: ForgeTarget;
  feedback: PrFeedback;
  headSha: string;
}

/** What was sent and pushed so far for a pull request, from the events of its runs. */
interface History {
  sent: Set<string>;
  /** Automatic rounds since a person last sent or pushed. */
  rounds: number;
  stopped: PrFeedbackStop | null;
  /** Feedback was sent, and the work since has not been pushed. */
  owesPush: boolean;
  closed: boolean;
}

export class PrFeedbackService {
  private readonly lock = new KeyedMutex();
  private timer: NodeJS.Timeout | undefined;
  private passing: Promise<void> | null = null;
  private stopped = false;
  private pausedUntil = 0;
  /** The run the last pass ended with, when there were more than one pass looks at. */
  private after = '';
  private readonly log: (message: string, error: unknown) => void;
  private readonly now: () => number;

  constructor(
    private readonly db: Db,
    private readonly runService: RunService,
    private readonly forge: ForgeService,
    private readonly options: PrFeedbackOptions = {},
  ) {
    this.log = options.log ?? (() => undefined);
    this.now = options.now ?? Date.now;
  }

  start(intervalMs = PR_FEEDBACK_INTERVAL_MS): void {
    this.timer = setInterval(() => void this.pass(), intervalMs);
    this.timer.unref();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    clearInterval(this.timer);
    await this.passing;
  }

  /** What the run's pull request got back; null when the run has none that can be read. */
  async get(runId: string): Promise<PrFeedback | null> {
    const run = this.current(runId);
    return (await this.look(run))?.feedback ?? null;
  }

  /** Sends what the person saw. */
  async send(runId: string, keys: string[]): Promise<PrFeedback> {
    const run = this.current(runId);
    return this.lock.run(run.id, async () => {
      const seen = await this.mustLook(run);
      const wanted = new Set(keys);
      const items = seen.feedback.items.filter((i) => wanted.has(i.key));
      if (items.length === 0)
        throw conflict('This feedback was sent already, or changed since. Look at it again.');
      await this.deliver(run, seen.feedback, items, false);
      return (await this.mustLook(run)).feedback;
    });
  }

  /** Commits what is left in the run's folder and pushes its branch to the pull request. */
  async push(runId: string): Promise<PrFeedback> {
    const run = this.current(runId);
    return this.lock.run(run.id, async () => {
      const seen = await this.mustLook(run);
      await this.pushWork(run, seen.feedback.number, false);
      return (await this.mustLook(run)).feedback;
    });
  }

  /**
   * Finished work goes to the Git server: commits what is left, pushes the branch, and opens a pull
   * request unless one is open for it. Throws what a person has to know.
   */
  async openFinished(runId: string): Promise<void> {
    await this.lock.run(runId, async () => {
      const run = this.runService.getRun(runId);
      const project = this.db.select().from(projects).where(eq(projects.id, run.projectId)).get()!;
      const ticket = run.ticketId
        ? this.db.select().from(tickets).where(eq(tickets.id, run.ticketId)).get()
        : undefined;
      const { subject } = runCommit(this.db, run, ticket ?? null);
      await this.commitWork(run, subject);
      await this.runService.push(run.id);
      const { pullRequest } = await this.forge.getRunForgeStatus(run.id);
      if (pullRequest?.state === 'open') {
        this.runService.note(run.id, 'pr_feedback_pushed', { number: pullRequest.number, automatic: true });
        return;
      }
      const said = this.runService.latestCompletion(run.id)?.summary.trim();
      await this.forge.createPullRequest(run.id, {
        title: (ticket?.title ?? run.title ?? subject).slice(0, 300),
        body: [said?.slice(0, 20_000), ticket ? `Task ${ticket.key} in Emberline.` : 'Opened by Emberline.']
          .filter(Boolean)
          .join('\n\n'),
        baseBranch: factoryWorkingBranch(this.db, project.id, project.defaultBranch) ?? project.defaultBranch,
        pushFirst: false,
      });
    });
  }

  /** One look at the open pull requests of the projects that do something about them. Never throws. */
  pass(): Promise<void> {
    if (this.passing) return this.passing;
    if (this.stopped || this.now() < this.pausedUntil) return Promise.resolve();
    this.passing = this.passOnce()
      .catch((error: unknown) => this.log('looking at pull requests failed', error))
      .finally(() => (this.passing = null));
    return this.passing;
  }

  private async passOnce(): Promise<void> {
    const automatic = this.db
      .select({ id: projects.id })
      .from(projects)
      .where(isNull(projects.archivedAt))
      .all()
      .filter((p) => {
        const { automatic: sends, open } = readPrFeedbackSettings(this.db, p.id);
        return sends || open;
      })
      .map((p) => p.id);
    if (automatic.length === 0) return;
    const withPr = this.db
      .selectDistinct({ id: runs.id })
      .from(runs)
      .innerJoin(runEvents, eq(runEvents.runId, runs.id))
      .where(
        and(inArray(runs.projectId, automatic), eq(runEvents.type, 'pr_created'), isNull(runs.resolution)),
      )
      .all();
    const ids = [...new Set(withPr.map((r) => successorChain(this.db, r.id).at(-1)!))]
      .filter((id) => !this.history(id).closed)
      .sort();
    const from = ids.findIndex((id) => id > this.after);
    const order = from < 0 ? ids : [...ids.slice(from), ...ids.slice(0, from)];
    for (const id of order.slice(0, RUNS_PER_PASS)) {
      if (this.stopped) return;
      this.after = id;
      try {
        await this.lock.run(id, () => this.automatic(id));
      } catch (error) {
        if (error instanceof RateLimitError) {
          this.pausedUntil = error.resetAt;
          return;
        }
        this.log(`the pull request of run ${id} could not be followed`, error);
      }
    }
  }

  /** The next step for one pull request, if it is Emberline's turn: push the fix, or send what is new. */
  private async automatic(runId: string): Promise<void> {
    const run = this.runService.getRun(runId);
    // Only a finished run nothing holds: not at work, not asking, and through its own checks.
    if (run.status.kind !== 'ready' || run.contender) return;
    const settings = readPrFeedbackSettings(this.db, run.projectId);
    if (settings.open) {
      const { pullRequest } = await this.forge.getRunForgeStatus(run.id);
      if (pullRequest?.state === 'merged') {
        if ((await this.options.merged?.(run, pullRequest.number)) === false) return;
        this.runService.note(runId, 'pr_feedback_closed', { number: pullRequest.number });
        return;
      }
    }
    if (!settings.automatic) return;
    const history = this.history(runId);
    if (history.stopped) return;
    const seen = await this.look(run);
    if (!seen || this.stopped) return;
    const { feedback } = seen;
    if (!feedback.open) {
      this.runService.note(runId, 'pr_feedback_closed', { number: feedback.number });
      return;
    }
    if (history.owesPush && feedback.unpushed) {
      try {
        await this.pushWork(run, feedback.number, true);
      } catch (error) {
        this.halt(run, feedback.number, {
          reason: 'push',
          message: (error instanceof Error ? error.message : String(error)).slice(0, 500),
        });
      }
      return;
    }
    // Every check first, so that one round has them all.
    if (feedback.checksPending || feedback.items.length === 0) return;
    if (history.rounds >= PR_FEEDBACK_ROUNDS) {
      this.halt(run, feedback.number, { reason: 'rounds', message: null });
      return;
    }
    await this.deliver(run, feedback, feedback.items, true);
  }

  private halt(run: Run, number: number, stop: PrFeedbackStop): void {
    this.runService.note(run.id, 'pr_feedback_stopped', { number, ...stop });
    this.options.notify?.(run, number, stop);
  }

  private async deliver(
    run: Run,
    feedback: PrFeedback,
    items: PrFeedbackItem[],
    automatic: boolean,
  ): Promise<void> {
    if (!feedback.open) throw conflict('The pull request is not open any more.');
    const hint = this.options.completionHint?.(run) ?? '';
    const { text, included } = prFeedbackPrompt(feedback, items, RUN_PROMPT_MAX - hint.length);
    if (included.length === 0) throw conflict('The feedback is too long to send.');
    if (!automatic) await this.options.personContinues?.(run.id);
    await this.runService.prompt(run.id, `${text}${hint}`, { automatic });
    this.runService.note(run.id, 'pr_feedback_sent', {
      number: feedback.number,
      automatic,
      keys: included.map((i) => i.key),
    });
  }

  private async pushWork(run: Run, number: number, automatic: boolean): Promise<void> {
    if (!atPrompt(run.state)) throw conflict('The agent is still at work. Push once it is finished.');
    await this.commitWork(run, `fix: address feedback on pull request #${number}`);
    await this.runService.push(run.id);
    this.runService.note(run.id, 'pr_feedback_pushed', { number, automatic });
  }

  private async commitWork(run: Run, message: string): Promise<void> {
    const dir = run.worktreePath;
    if (await this.uncommitted(dir)) {
      await this.runService.commit(run.id, { message, stageAll: true });
    } else {
      // The agent committed by itself: what it wrote gets the same look before it leaves this machine.
      await assertCommitSecretFree(effectiveFactorySettings(this.db, run.projectId), run.id, dir);
    }
  }

  private async uncommitted(dir: string): Promise<boolean> {
    return (await git(dir, ['status', '--porcelain', '--', '.', ...SCRATCH_EXCLUDES])) !== '';
  }

  /** Whether the run's folder has work that the pull request's newest commit does not. */
  private async unpushed(dir: string, headSha: string): Promise<boolean> {
    if (!existsSync(dir)) return false;
    if (await this.uncommitted(dir)) return true;
    // Unknown here: someone else pushed to it, and nothing says what is missing there.
    const ahead = await git(dir, ['rev-list', '--count', `${headSha}..HEAD`]).catch(() => '0');
    return Number(ahead) > 0;
  }

  private current(runId: string): Run {
    this.runService.getRun(runId);
    return this.runService.getRun(successorChain(this.db, runId).at(-1)!);
  }

  private async mustLook(run: Run): Promise<Seen> {
    const seen = await this.look(run);
    if (!seen) throw conflict('This run has no pull request whose feedback can be read.');
    return seen;
  }

  private async look(run: Run): Promise<Seen | null> {
    const recorded = this.forge.recordedPullRequest(run.id);
    const reader = recorded && this.forge.readers[recorded.provider];
    if (!reader) return null;
    const target = await this.forge.projectRemote(run.projectId);
    // The project's repository may have changed since: the number means another pull request there.
    if (target.remote.provider !== recorded.provider || !isOfRepository(recorded, target.remote)) return null;
    const pr = await reader.pullRequest(target, recorded.number);
    if (pr.headBranch !== run.branch) return null;
    const checks = pr.open
      ? await reader.checks(target, { number: recorded.number, headSha: pr.headSha })
      : { failed: [], leftOut: 0, pending: false, unread: false };
    const { sent, stopped } = this.history(run.id);
    return {
      target,
      headSha: pr.headSha,
      feedback: {
        provider: recorded.provider,
        number: recorded.number,
        url: recorded.url,
        open: pr.open,
        items: pr.open ? [...checks.failed, ...pr.comments].filter((i) => !sent.has(i.key)) : [],
        leftOut: pr.leftOut,
        checksLeftOut: checks.leftOut,
        checksPending: checks.pending,
        checksUnread: checks.unread,
        unpushed: pr.open && (await this.unpushed(run.worktreePath, pr.headSha)),
        automatic: readPrFeedbackSettings(this.db, run.projectId).automatic,
        stopped,
      },
    };
  }

  private history(runId: string): History {
    const events = this.db
      .select({ type: runEvents.type, payload: runEvents.payload })
      .from(runEvents)
      .where(
        and(inArray(runEvents.runId, predecessorChain(this.db, runId)), inArray(runEvents.type, [...EVENTS])),
      )
      .orderBy(asc(runEvents.id))
      .all();
    const out: History = { sent: new Set(), rounds: 0, stopped: null, owesPush: false, closed: false };
    for (const { type, payload } of events) {
      const p = (payload ?? {}) as { automatic?: boolean; keys?: string[] } & Partial<PrFeedbackStop>;
      if (type === 'pr_feedback_closed') out.closed = true;
      else if (type === 'pr_feedback_stopped')
        out.stopped = { reason: p.reason ?? 'push', message: p.message ?? null };
      else {
        if (!p.automatic) {
          out.rounds = 0;
          out.stopped = null;
        }
        out.owesPush = type === 'pr_feedback_sent';
        if (type === 'pr_feedback_sent') {
          for (const key of p.keys ?? []) out.sent.add(key);
          if (p.automatic) out.rounds += 1;
        }
      }
    }
    return out;
  }
}
