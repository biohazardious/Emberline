import { createReadStream } from 'node:fs';
import { Readable } from 'node:stream';
import type { BackupDownloadResponse, BackupsResponse, RestoreBackupResponse } from '@emberline/protocol';
import type { FastifyInstance } from 'fastify';
import type { BackupService } from '../backups/service.js';
import { badRequest } from '../errors.js';

type Named = { Params: { name: string } };

export function registerBackupRoutes(app: FastifyInstance, backups: BackupService): void {
  app.get('/api/backups', async (): Promise<BackupsResponse> => backups.get());

  app.post('/api/backups', async (): Promise<BackupsResponse> => backups.create());

  app.patch('/api/backups/schedule', async (request): Promise<BackupsResponse> =>
    backups.updateSchedule(request.body ?? {}),
  );

  app.put('/api/backups/second-place', async (request): Promise<BackupsResponse> =>
    backups.setSecondPlace(request.body),
  );

  // In a scope of its own: only here a body is taken as it comes, whatever its size.
  void app.register(async (scope) => {
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser('application/octet-stream', (_request, payload, done) => done(null, payload));
    scope.post<{ Querystring: { name?: string } }>(
      '/api/backups/upload',
      { bodyLimit: Number.MAX_SAFE_INTEGER },
      async (request): Promise<BackupsResponse> => {
        if (!(request.body instanceof Readable)) throw badRequest('Send the backup file.');
        return backups.upload(String(request.query.name ?? ''), request.body);
      },
    );
  });

  app.delete<Named>('/api/backups/:name', async (request): Promise<BackupsResponse> =>
    backups.remove(request.params.name),
  );

  app.post<Named>('/api/backups/:name/restore', async (request): Promise<RestoreBackupResponse> =>
    backups.restore(request.params.name),
  );

  app.post<Named>('/api/backups/:name/download-link', async (request): Promise<BackupDownloadResponse> => ({
    url: backups.downloadLink(request.params.name),
  }));

  app.get<{ Params: { token: string } }>('/api/backups/download/:token', async (request, reply) => {
    const backup = backups.linkedBackup(request.params.token);
    return reply
      .header('content-type', 'application/octet-stream')
      .header('content-disposition', `attachment; filename="${backup.name}"`)
      .header('content-length', backup.sizeBytes)
      .header('cache-control', 'no-store')
      .send(createReadStream(backup.file));
  });
}
