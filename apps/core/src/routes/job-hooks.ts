import type { FastifyInstance } from 'fastify';
import { JOB_HOOK_ROUTE } from '../auth/plugin.js';
import type { JobHookService } from '../cron/job-hook.js';
import { HttpError } from '../errors.js';

/** A caller's body may be larger than what the agent gets to see of it, but not endless. */
const BODY_LIMIT = 64 * 1024;

/**
 * The web addresses of scheduled jobs. No session: the job's own secret is all that counts here, and
 * the answer says nothing about the project or the run. Register it in a scope of its own, for it
 * takes any body as text.
 */
export function registerJobHookRoutes(scope: FastifyInstance, hooks: JobHookService): void {
  scope.removeAllContentTypeParsers();
  scope.addContentTypeParser('*', { parseAs: 'string' }, (_request, body, done) => done(null, body));

  scope.post<{ Params: { id: string } }>(
    JOB_HOOK_ROUTE,
    {
      bodyLimit: BODY_LIMIT,
      // Before the body is read.
      onRequest: async (request) => {
        hooks.authorize(request.params.id, request.headers.authorization);
      },
    },
    async (request, reply): Promise<{ started: true }> => {
      // Again: the secret may have been renewed while the body came in.
      const job = hooks.authorize(request.params.id, request.headers.authorization);
      try {
        await hooks.start(job, typeof request.body === 'string' ? request.body : '', (err) =>
          request.log.warn({ err }, `starting the scheduled job ${job.id} through its web address failed`),
        );
      } catch (error) {
        const wait = error instanceof HttpError ? error.details?.retryAfterSeconds : undefined;
        if (typeof wait === 'number') reply.header('retry-after', String(wait));
        throw error;
      }
      return reply.code(202).send({ started: true });
    },
  );
}
