/** API contracts: notifications (ntfy, webhook, Web Push). */
import { z } from 'zod';

export const NotificationProvider = z.enum(['ntfy', 'webhook']);
export type NotificationProvider = z.infer<typeof NotificationProvider>;

export const NotificationSettings = z.object({
  enabled: z.boolean(),
  provider: NotificationProvider,
  /** Target URL (e.g. https://ntfy.sh/my-emberline-topic or Discord/Slack/generic webhook URL). */
  url: z.string(),
  /** Optional Bearer token (for private ntfy servers or authenticated webhooks). */
  token: z.string().nullable(),
  onRateLimited: z.boolean(),
  onQuotaResumed: z.boolean(),
  onWaitingInput: z.boolean(),
  onRunFinished: z.boolean(),
  /** A pull that stops for a person, and a finished release. Absent in settings stored before it. */
  onGitEvents: z.boolean().default(true),
  /** Where this Emberline is reached, for the link in a message. Empty: messages carry no link. */
  baseUrl: z.string().default(''),
});
export type NotificationSettings = z.infer<typeof NotificationSettings>;

/** What the API returns: the token itself never leaves the server (S14). */
export const NotificationSettingsView = NotificationSettings.omit({ token: true }).extend({
  tokenConfigured: z.boolean(),
});
export type NotificationSettingsView = z.infer<typeof NotificationSettingsView>;

export const UpdateNotificationSettingsBody = z
  .object({
    enabled: z.boolean(),
    provider: NotificationProvider,
    url: z.string().trim().max(1000),
    token: z.string().trim().max(500).nullable(),
    onRateLimited: z.boolean(),
    onQuotaResumed: z.boolean(),
    onWaitingInput: z.boolean(),
    onRunFinished: z.boolean(),
    onGitEvents: z.boolean(),
    baseUrl: z.string().trim().max(300),
  })
  .partial();
export type UpdateNotificationSettingsBody = z.input<typeof UpdateNotificationSettingsBody>;

export const TestNotificationResponse = z.object({
  ok: z.boolean(),
  status: z.number().int().nullable(),
  error: z.string().nullable(),
});
export type TestNotificationResponse = z.infer<typeof TestNotificationResponse>;

/** A browser that asked for notifications. Its keys and address stay on the server. */
export const PushDevice = z.object({
  /** SHA-256 of the subscription's address (base64url), so a browser can tell which device it is. */
  id: z.string(),
  name: z.string(),
  createdAt: z.string(),
});
export type PushDevice = z.infer<typeof PushDevice>;

export const PushDevicesResponse = z.object({
  /** The key the browser subscribes with. */
  publicKey: z.string(),
  devices: z.array(PushDevice),
});
export type PushDevicesResponse = z.infer<typeof PushDevicesResponse>;

const Base64Url = z.string().regex(/^[A-Za-z0-9_-]+$/);

export const SubscribePushBody = z.object({
  endpoint: z
    .url({ protocol: /^https$/ })
    .max(1000),
  p256dh: Base64Url.max(200),
  auth: Base64Url.max(100),
  name: z.string().trim().min(1).max(80),
});
export type SubscribePushBody = z.infer<typeof SubscribePushBody>;
