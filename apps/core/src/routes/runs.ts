import {
  BROWSER_CHECK_TITLE,
  isBrowserCheck,
  type AgentPreviewResponse,
  type AgentTestAccounts,
  AnswerRequest,
  type AnswerResponse,
  type BranchRunBody,
  DiffScope,
  GitCommitBody,
  type GitCommitResponse,
  type GitPushResponse,
  GitStageBody,
  HandoffBody,
  HookEnvelope,
  NextMessageBody,
  RunReminderBody,
  NextMessageRef,
  type PruneWorktreeResponse,
  RecoverRequest,
  type RecoverResponse,
  ResumeRunBody,
  type Run,
  type RunArtifact,
  type RunBrowser,
  type RunBuildOutputsResponse,
  type RunDetail,
  type RunEvent,
  type RunDiffSummary,
  type RunFileDiff,
  type RunQuestion,
  type RunRecovery,
  type RunTimeline,
  type RunTimelineUpdate,
  type SuggestAnswerResponse,
  StartWorkBody,
  type TicketCompleteBody,
  TicketPromptBody,
} from '@emberline/protocol';
import type { FastifyInstance } from 'fastify';
import { badRequest } from '../errors.js';
import type { NextMessages } from '../runs/next-message.js';
import type { Reminders } from '../runs/reminders.js';
import type { QuestionService } from '../runs/question-service.js';
import { sendWithFiles } from '../runs/prompt-files.js';
import type { RecoveryService } from '../runs/recovery-service.js';
import type { RunService } from '../runs/service.js';
import type { RunBranches } from '../tickets/branches.js';
import type { TimelineService } from '../runs/timeline-service.js';
import { timelineUpdate } from '../runs/timeline-update.js';
import type { Scheduler } from '../scheduler/service.js';
import type { TokenLimitService } from '../usage/token-limit.js';
import { contentDisposition, UNTRUSTED_CONTENT_CSP } from '../security-headers.js';

/** Hook payloads can carry large tool inputs; core keeps only a summary. */
const HOOK_BODY_LIMIT = 8 * 1024 * 1024;
/** 25 MB of files as base64 (x4/3) plus the text and JSON overhead. */
export const ANSWER_BODY_LIMIT = 36 * 1024 * 1024;
/** Less than the hook itself waits for its answer (packages/hook). */
const HOOK_SETTLE_MS = 1_200;
/** The `preview` tool sends `{}` or `{"restart":true}`. */
const PREVIEW_TOOL_BODY_LIMIT = 1024;
/** A list of runs waits at most this long for the figures of logs that were not read before. */
const USAGE_WAIT_MS = 2_000;

export function registerRunRoutes(
  app: FastifyInstance,
  runs: RunService,
  scheduler: Scheduler,
  recovery: RecoveryService,
  questions: QuestionService,
  timelines: TimelineService,
  tokenLimit: TokenLimitService,
  branches: RunBranches,
  nextMessages: NextMessages,
  reminders: Reminders,
  recheck: (runId: string) => Run,
): void {
  /** Without the prompts, like the run events: they can be long, and a list needs only what the run is about. `ids`: only these. */
  app.get<{ Querystring: { ids?: string } }>('/api/runs', async (request): Promise<Run[]> => {
    const read = () =>
      request.query.ids === undefined ? runs.list() : runs.listOf(request.query.ids.split(','));
    const first = read();
    const list = (await runs.usageRead(USAGE_WAIT_MS)) ? read() : first;
    return list.map((run) => ({ ...run, prompt: isBrowserCheck(run) ? BROWSER_CHECK_TITLE : '' }));
  });

  app.get<{ Params: { id: string } }>('/api/runs/:id', async (request): Promise<RunDetail> =>
    runs.get(request.params.id),
  );

  /** What happened in the run after the event with the id `after`: a page that follows it asks for no more. */
  app.get<{ Params: { id: string }; Querystring: { after?: string } }>(
    '/api/runs/:id/events',
    async (request): Promise<RunEvent[]> => {
      const after = Number(request.query.after ?? 0);
      if (!Number.isSafeInteger(after) || after < 0) throw badRequest('after is the id of an event');
      return runs.events(request.params.id, after);
    },
  );

  /** The run's Activity: turns, steps and answers. */
  app.get<{ Params: { id: string }; Querystring: { have?: string } }>(
    '/api/runs/:id/timeline',
    async (request): Promise<RunTimeline | RunTimelineUpdate> => {
      const { have } = request.query;
      const timeline = await timelines.get(request.params.id);
      return have === undefined ? timeline : timelineUpdate(timeline, String(have));
    },
  );

  /** Whether the run is in the browser now, and its steps there. */
  app.get<{ Params: { id: string } }>('/api/runs/:id/browser', async (request): Promise<RunBrowser> =>
    runs.browserOf(request.params.id),
  );

  /** A copy of the agent goes on from one of its answers; a person keeps one of the two. */
  app.post<{ Params: { id: string } }>('/api/runs/:id/branch', async (request, reply): Promise<Run> => {
    const run = await branches.start(request.params.id, request.body as BranchRunBody);
    await tokenLimit.personContinues(run.id);
    reply.code(201);
    return run;
  });

  /** Queues the run; it starts right away when a slot and quota are available. */
  app.post('/api/runs', async (request, reply): Promise<Run> => {
    runs.refuseUnknownModel(request.body);
    const run = await scheduler.submit(request.body as never);
    reply.code(201);
    return run;
  });

  app.post<{ Params: { id: string } }>('/api/runs/:id/stop', async (request): Promise<Run> =>
    runs.stop(request.params.id),
  );

  /** A person is done with a finished or failed run without merging it; its files and branch stay. */
  app.post<{ Params: { id: string } }>('/api/runs/:id/dismiss', async (request): Promise<Run> =>
    runs.dismiss(request.params.id),
  );

  /**
   * Manual resume (ignores the quota pause): live session gets a prompt, ended ones `--resume`.
   * Without text, a held run is told what holds it (its recovery's first prompt) instead of a bare "continue".
   */
  app.post<{ Params: { id: string } }>('/api/runs/:id/resume', async (request): Promise<Run> => {
    const { text } = ResumeRunBody.parse(request.body ?? {});
    await tokenLimit.personContinues(request.params.id);
    return runs.resume(
      request.params.id,
      text || (await recovery.holdPrompt(request.params.id)) || undefined,
    );
  });

  /** Continues a waiting run on another provider/model in the same worktree. */
  app.post<{ Params: { id: string } }>('/api/runs/:id/handoff', async (request, reply): Promise<Run> => {
    const { route } = HandoffBody.parse(request.body ?? {});
    await tokenLimit.personContinues(request.params.id);
    const run = await scheduler.handOff(request.params.id, route);
    reply.code(201);
    return run;
  });

  /** What the run waits on, for the Answer dialog; 404 no_question when nothing. */
  app.get<{ Params: { id: string } }>('/api/runs/:id/question', async (request): Promise<RunQuestion> =>
    questions.get(request.params.id),
  );

  /** A drafted answer from Claude, read-only; 409 when unavailable or already being written. */
  app.post<{ Params: { id: string } }>(
    '/api/runs/:id/question/suggest',
    async (request): Promise<SuggestAnswerResponse> => questions.suggest(request.params.id),
  );

  /** Stores the answer's files in the worktree and delivers the answer as a prompt. */
  app.post<{ Params: { id: string } }>(
    '/api/runs/:id/answer',
    { bodyLimit: ANSWER_BODY_LIMIT },
    async (request): Promise<AnswerResponse> => {
      const answer = AnswerRequest.parse(request.body ?? {});
      await tokenLimit.personContinues(request.params.id);
      return questions.answer(request.params.id, answer);
    },
  );

  /** Why a held run is held and what can be done about it; null when nothing holds it for a person. */
  app.get<{ Params: { id: string } }>(
    '/api/runs/:id/recovery',
    async (request): Promise<RunRecovery | null> => recovery.get(request.params.id),
  );

  /** Delivers a person's prompt to a held run: its own session, or a successor on the same branch. */
  app.post<{ Params: { id: string } }>('/api/runs/:id/recover', async (request): Promise<RecoverResponse> => {
    const { text } = RecoverRequest.parse(request.body ?? {});
    await tokenLimit.personContinues(request.params.id);
    return recovery.recover(request.params.id, text);
  });

  /** Lets a run that only planned do the work, with what the person adds. */
  app.post<{ Params: { id: string } }>(
    '/api/runs/:id/start-work',
    { bodyLimit: ANSWER_BODY_LIMIT },
    async (request): Promise<Run> => {
      const { text, attachments } = StartWorkBody.parse(request.body ?? {});
      const { id, worktreePath } = runs.getRun(request.params.id);
      return sendWithFiles(worktreePath, text, attachments, async (added) => {
        await tokenLimit.personContinues(id);
        return recovery.startWork(id, added.trim());
      });
    },
  );

  /** Runs the checks again on a run whose build failed; it goes on when they pass. */
  app.post<{ Params: { id: string } }>('/api/runs/:id/run-checks', async (request): Promise<Run> =>
    recheck(request.params.id),
  );

  /** Sends a follow-up prompt into a live run (or resumes an ended session with that prompt). */
  app.post<{ Params: { id: string } }>(
    '/api/runs/:id/prompt',
    { bodyLimit: ANSWER_BODY_LIMIT },
    async (request): Promise<Run> => {
      const { text, attachments } = TicketPromptBody.parse(request.body);
      const { id, worktreePath } = runs.getRun(request.params.id);
      return sendWithFiles(worktreePath, text, attachments, async (message) => {
        await tokenLimit.personContinues(id);
        return runs.prompt(id, message);
      });
    },
  );

  /** Lets what the run asks rest until a time; `DELETE` brings it back now. */
  app.put<{ Params: { id: string } }>('/api/runs/:id/reminder', async (request): Promise<Run> =>
    reminders.set(request.params.id, RunReminderBody.parse(request.body ?? {}).at),
  );

  app.delete<{ Params: { id: string } }>('/api/runs/:id/reminder', async (request): Promise<Run> =>
    reminders.remove(request.params.id),
  );

  /** Keeps a message for the agent's next turn, or changes the one that waits. */
  app.put<{ Params: { id: string } }>(
    '/api/runs/:id/next-message',
    { bodyLimit: ANSWER_BODY_LIMIT },
    async (request): Promise<Run> =>
      nextMessages.set(request.params.id, NextMessageBody.parse(request.body ?? {})),
  );

  app.post<{ Params: { id: string } }>('/api/runs/:id/next-message/send', async (request): Promise<Run> =>
    nextMessages.sendNow(request.params.id, NextMessageRef.parse(request.body ?? {}).id),
  );

  app.delete<{ Params: { id: string } }>('/api/runs/:id/next-message', async (request): Promise<Run> =>
    nextMessages.remove(request.params.id, NextMessageRef.parse(request.query ?? {}).id),
  );

  /** Per-run git diff summary against base branch (`branch`), `unstaged`, or `staged`. */
  app.get<{ Params: { id: string }; Querystring: { scope?: string } }>(
    '/api/runs/:id/diff',
    async (request): Promise<RunDiffSummary> => {
      const scope = request.query.scope ? DiffScope.parse(request.query.scope) : 'branch';
      return runs.diff(request.params.id, scope);
    },
  );

  /** Full original/modified contents and patch for a single file in the run's worktree. */
  app.get<{ Params: { id: string }; Querystring: { path?: string; scope?: string } }>(
    '/api/runs/:id/diff/file',
    async (request): Promise<RunFileDiff> => {
      if (!request.query.path) throw badRequest('query parameter "path" is required');
      const scope = request.query.scope ? DiffScope.parse(request.query.scope) : 'branch';
      return runs.fileDiff(request.params.id, request.query.path, scope);
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/runs/:id/git/stage',
    async (request): Promise<RunDiffSummary> => {
      const body = GitStageBody.parse(request.body ?? {});
      return runs.stage(request.params.id, body);
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/runs/:id/git/commit',
    async (request): Promise<GitCommitResponse> => {
      const body = GitCommitBody.parse(request.body ?? {});
      return runs.commit(request.params.id, body);
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/runs/:id/git/push',
    async (request): Promise<GitPushResponse> => {
      return runs.push(request.params.id);
    },
  );

  app.get<{ Params: { id: string } }>('/api/runs/:id/artifacts', async (request): Promise<RunArtifact[]> =>
    runs.artifacts(request.params.id),
  );

  app.get<{ Params: { id: string }; Querystring: { path?: string } }>(
    '/api/runs/:id/artifacts/raw',
    async (request, reply) => {
      if (!request.query.path) throw badRequest('query parameter "path" is required');
      const { buffer, contentType, fileName } = await runs.readArtifact(
        request.params.id,
        request.query.path,
      );
      reply.header('Content-Type', contentType);
      reply.header('Content-Disposition', contentDisposition('inline', fileName));
      // Agent-written HTML/SVG must not run with the Emberline origin.
      reply.header('Content-Security-Policy', UNTRUSTED_CONTENT_CSP);
      return reply.send(buffer);
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/runs/:id/build-outputs',
    async (request): Promise<RunBuildOutputsResponse> => runs.buildOutputs(request.params.id),
  );

  /** Streams a build output (APKs can be hundreds of MB) as a download, never inline. */
  app.get<{ Params: { id: string }; Querystring: { path?: string } }>(
    '/api/runs/:id/build-outputs/download',
    async (request, reply) => {
      if (!request.query.path) throw badRequest('query parameter "path" is required');
      const { stream, fileName, size } = await runs.openBuildOutput(request.params.id, request.query.path);
      try {
        reply.header('Content-Type', 'application/octet-stream');
        reply.header('Content-Length', String(size));
        reply.header('Content-Disposition', contentDisposition('attachment', fileName));
        reply.header('Content-Security-Policy', UNTRUSTED_CONTENT_CSP);
      } catch (error) {
        stream.destroy();
        throw error;
      }
      return reply.send(stream);
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/runs/:id/worktree/prune',
    async (request): Promise<PruneWorktreeResponse> =>
      runs.pruneWorktree(request.params.id, (request.body ?? {}) as never),
  );

  app.get<{ Params: { id: string } }>('/api/runs/:id/preview', async (request) =>
    runs.previewStatus(request.params.id, request.host),
  );

  app.post<{ Params: { id: string } }>('/api/runs/:id/preview/start', async (request) =>
    runs.startPreview(request.params.id, request.body ?? {}, request.host),
  );

  app.post<{ Params: { id: string } }>('/api/runs/:id/preview/stop', async (request) =>
    runs.stopPreview(request.params.id, request.host),
  );

  app.post<{ Params: { id: string } }>('/api/runs/:id/preview/framing', async (request) =>
    runs.recheckPreviewFraming(request.params.id, request.host),
  );

  app.post('/api/runs/gc', async (request) => {
    return runs.garbageCollect((request.body ?? {}) as never);
  });

  app.delete<{ Params: { id: string } }>('/api/runs/:id', async (request) => {
    await runs.remove(request.params.id);
    return { ok: true };
  });

  /**
   * Called by `emberline-hook` inside the runner. Exempt from cookie/CSRF auth (see auth
   * plugin); authenticated by the per-run bearer token instead.
   */
  app.post('/api/internal/hooks', { bodyLimit: HOOK_BODY_LIMIT }, async (request) => {
    const envelope = HookEnvelope.parse(request.body);
    const header = request.headers.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
    const run = runs.ingestHook(envelope, token);
    // The agent goes on once its hook is answered: its files are saved first when that is quick.
    if (envelope.event === 'Stop') await runs.points.settled(run.id, HOOK_SETTLE_MS);
    return { ok: true, state: run.state };
  });

  /** The agent's `ticket_complete` MCP tool; same per-run bearer token as the hooks. */
  app.post<{ Params: { id: string } }>(
    '/api/internal/runs/:id/complete',
    { bodyLimit: HOOK_BODY_LIMIT },
    async (request) => {
      const header = request.headers.authorization;
      const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
      runs.recordCompletion(request.params.id, token, request.body as TicketCompleteBody);
      return { ok: true };
    },
  );

  /** The agent's `check_result` MCP tool: how its check of the app in the browser ended. */
  app.post<{ Params: { id: string } }>(
    '/api/internal/runs/:id/check-result',
    { bodyLimit: HOOK_BODY_LIMIT },
    async (request) => {
      const header = request.headers.authorization;
      const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
      runs.recordCheckResult(request.params.id, token, request.body);
      return { ok: true };
    },
  );

  /** The agent's `test_account` tool: the logins its task may use, passwords included. */
  app.post<{ Params: { id: string } }>(
    '/api/internal/runs/:id/test-account',
    { bodyLimit: PREVIEW_TOOL_BODY_LIMIT },
    async (request): Promise<AgentTestAccounts> => {
      const header = request.headers.authorization;
      const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
      return runs.agentTestAccounts(request.params.id, token);
    },
  );

  /**
   * The agent's `preview` tool (`emberline-mcp`): starts this run's own preview if needed and answers
   * its runner-side URL. Same per-run bearer token; the run is the token's, never one from the body.
   */
  app.post<{ Params: { id: string } }>(
    '/api/internal/runs/:id/preview',
    { bodyLimit: PREVIEW_TOOL_BODY_LIMIT },
    async (request): Promise<AgentPreviewResponse> => {
      const header = request.headers.authorization;
      const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
      return runs.agentPreview(request.params.id, token, request.body);
    },
  );

  /** `emberline-mcp` checks in on startup: this run's agent has the `ticket_complete` tool. No body. */
  app.post<{ Params: { id: string } }>('/api/internal/runs/:id/completion-tool', async (request) => {
    const header = request.headers.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
    runs.recordCompletionToolReady(request.params.id, token);
    return { ok: true };
  });
}
