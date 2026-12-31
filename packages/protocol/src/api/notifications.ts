/** API contracts: notifications (ntfy, webhook, Web Push). */
import { z } from 'zod';

export const NotificationProvider = z.enum(['ntfy', 'webhook']);
export type NotificationProvider = z.infer<typeof NotificationProvider>;

const ClockTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'a time must look like 22:00');

function isTimeZone(name: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: name });
    return true;
  } catch {
    return false;
  }
}

/** A daily time in which nothing is sent. `to` before `from` ends it the next day. */
export const QuietHours = z
  .object({
    enabled: z.boolean(),
    from: ClockTime,
    to: ClockTime,
    /** IANA name; the browser that turns quiet hours on sends its own. */
    timeZone: z.string().max(100).refine(isTimeZone, 'unknown time zone'),
  })
  .refine((q) => q.from !== q.to, 'quiet hours must end at another time than they start');
export type QuietHours = z.infer<typeof QuietHours>;

export const DEFAULT_QUIET_HOURS: QuietHours = {
  enabled: false,
  from: '22:00',
  to: '08:00',
  timeZone: 'UTC',
};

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
  /**
   * A pull that stops for a person, and a release or deploy that ended. Absent in settings stored
   * before it.
   */
  onGitEvents: z.boolean().default(true),
  /** A newer Emberline is out. Absent in settings stored before it. */
  onNewVersion: z.boolean().default(true),
  /** Where this Emberline is reached, for the link in a message. Empty: messages carry no link. */
  baseUrl: z.string().default(''),
  /** Absent in settings stored before it. */
  quietHours: QuietHours.default(DEFAULT_QUIET_HOURS),
});
export type NotificationSettings = z.infer<typeof NotificationSettings>;

/** What the API returns: the token never leaves the server, and `url` is shortened to the server's name (S14). */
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
    onNewVersion: z.boolean(),
    baseUrl: z.string().trim().max(300),
    quietHours: QuietHours,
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
  endpoint: z.url({ protocol: /^https$/ }).max(1000),
  p256dh: Base64Url.max(200),
  auth: Base64Url.max(100),
  name: z.string().trim().min(1).max(80),
});
export type SubscribePushBody = z.infer<typeof SubscribePushBody>;
