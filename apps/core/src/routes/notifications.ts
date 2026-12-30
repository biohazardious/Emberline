import {
  type NotificationSettings,
  type NotificationSettingsView,
  type PushDevicesResponse,
  SubscribePushBody,
  type TestNotificationResponse,
  type UpdateNotificationSettingsBody,
} from '@emberline/protocol';
import type { FastifyInstance } from 'fastify';
import { badRequest } from '../errors.js';
import { type NotificationService, shownAddress } from '../notifications/service.js';

/** S14: the stored token and address are write-only; clients learn whether one is set, and the server's name. */
function toView({ token, url, ...rest }: NotificationSettings): NotificationSettingsView {
  return { ...rest, url: shownAddress(url), tokenConfigured: Boolean(token) };
}

export function registerNotificationRoutes(app: FastifyInstance, notifications: NotificationService): void {
  app.get('/api/notifications', async (): Promise<NotificationSettingsView> =>
    toView(notifications.getSettings()),
  );

  app.patch<{ Body: UpdateNotificationSettingsBody }>(
    '/api/notifications',
    async (request): Promise<NotificationSettingsView> =>
      toView(notifications.updateSettings(request.body ?? {})),
  );

  app.post('/api/notifications/test', async (): Promise<TestNotificationResponse> =>
    notifications.sendTest(),
  );

  const devices = (): PushDevicesResponse => ({
    publicKey: notifications.push.publicKey(),
    devices: notifications.push.list(),
  });

  app.get('/api/notifications/devices', async (): Promise<PushDevicesResponse> => devices());

  app.post('/api/notifications/devices', async (request): Promise<PushDevicesResponse> => {
    const body = SubscribePushBody.safeParse(request.body);
    if (!body.success) throw badRequest(body.error.issues[0]?.message ?? 'invalid subscription');
    notifications.push.add(body.data);
    return devices();
  });

  app.delete<{ Params: { id: string } }>(
    '/api/notifications/devices/:id',
    async (request): Promise<PushDevicesResponse> => {
      notifications.push.remove(request.params.id);
      return devices();
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/notifications/devices/:id/test',
    async (request): Promise<TestNotificationResponse> => notifications.testDevice(request.params.id),
  );
}
