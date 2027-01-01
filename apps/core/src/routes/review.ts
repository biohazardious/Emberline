import type {
  RequestChangesResponse,
  ReviewComment,
  RunMergeCheck,
  RunReviewState,
} from '@emberline/protocol';
import type { FastifyInstance } from 'fastify';
import type { MergeCheckService } from '../review/merge-check.js';
import type { ReviewService } from '../review/service.js';
import type { TokenLimitService } from '../usage/token-limit.js';

export function registerReviewRoutes(
  app: FastifyInstance,
  review: ReviewService,
  mergeChecks: MergeCheckService,
  tokenLimit: TokenLimitService,
): void {
  /** Can this run be merged, and if not, why? */
  app.get<{ Params: { id: string } }>('/api/runs/:id/merge-check', async (request): Promise<RunMergeCheck> =>
    mergeChecks.get(request.params.id),
  );
  app.get<{ Params: { id: string } }>(
    '/api/runs/:id/review',
    async (request): Promise<RunReviewState> => await review.state(request.params.id),
  );
  app.post<{ Params: { id: string } }>(
    '/api/runs/:id/review/comments',
    async (request, reply): Promise<ReviewComment> => {
      const comment = await review.addComment(request.params.id, request.body);
      reply.code(201);
      return comment;
    },
  );
  app.patch<{ Params: { id: string; commentId: string } }>(
    '/api/runs/:id/review/comments/:commentId',
    async (request): Promise<ReviewComment> =>
      await review.updateComment(request.params.id, request.params.commentId, request.body),
  );
  app.delete<{ Params: { id: string; commentId: string } }>(
    '/api/runs/:id/review/comments/:commentId',
    async (request, reply) => {
      review.deleteComment(request.params.id, request.params.commentId);
      return reply.code(204).send();
    },
  );
  app.post<{ Params: { id: string; commentId: string } }>(
    '/api/runs/:id/review/comments/:commentId/restore',
    async (request): Promise<ReviewComment> =>
      await review.restoreComment(request.params.id, request.params.commentId),
  );
  app.post<{ Params: { id: string } }>(
    '/api/runs/:id/review/request-changes',
    async (request): Promise<RequestChangesResponse> => {
      await tokenLimit.personContinues(request.params.id);
      return review.requestChanges(request.params.id, request.body);
    },
  );
  app.post<{ Params: { id: string } }>(
    '/api/runs/:id/review/verify-carried',
    async (request): Promise<RunReviewState> => {
      review.verifyCarried(request.params.id);
      return await review.state(request.params.id);
    },
  );
  app.put<{ Params: { id: string } }>(
    '/api/runs/:id/review/viewed',
    async (request): Promise<RunReviewState> => await review.markViewed(request.params.id, request.body),
  );
}
