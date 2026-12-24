import type { UploadsResponse } from '@emberline/protocol';
import type { FastifyInstance } from 'fastify';
import { contentDisposition, UNTRUSTED_CONTENT_CSP } from '../security-headers.js';
import type { UploadService } from '../uploads/service.js';

/** The files a person gave Emberline. Those of the assistant's chats are served and deleted beside their messages. */
export function registerUploadRoutes(app: FastifyInstance, uploads: UploadService): void {
  type File = { Params: { projectId: string; file: string } };

  app.get('/api/uploads', async (): Promise<UploadsResponse> => uploads.list());

  /** The original to download, with `inline` a PDF for the browser's own viewer, with `view` a picture to show. */
  app.get<File & { Querystring: { view?: string; inline?: string } }>(
    '/api/uploads/tasks/:projectId/:file',
    async (request, reply) => {
      const { projectId, file } = request.params;
      const view = request.query.view !== undefined;
      const { name, mimeType, bytes } = await uploads.taskFile(projectId, file, view);
      const pdf = request.query.inline !== undefined && bytes.subarray(0, 1024).includes('%PDF-');
      return reply
        .header('Content-Type', view ? mimeType : pdf ? 'application/pdf' : 'application/octet-stream')
        .header('Content-Disposition', contentDisposition(view || pdf ? 'inline' : 'attachment', name))
        .header('Content-Security-Policy', UNTRUSTED_CONTENT_CSP)
        .header('X-Content-Type-Options', 'nosniff')
        .send(bytes);
    },
  );

  app.delete<File>('/api/uploads/tasks/:projectId/:file', async (request) => {
    await uploads.deleteTaskFile(request.params.projectId, request.params.file);
    return { ok: true };
  });
}
