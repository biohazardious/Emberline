import type { PushDevicesResponse } from '@emberline/protocol';
import { api } from './api';
import { t } from './i18n';

export type PushSupport =
  | 'ready'
  /** Plain HTTP: browsers allow notifications only over HTTPS. */
  | 'insecure'
  /** iPhone and iPad allow them only for an app on the Home Screen. */
  | 'needs_install'
  | 'unsupported';

const isApplePhone = () =>
  /iPhone|iPad/.test(navigator.userAgent) ||
  (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

export function pushSupport(): PushSupport {
  if (!window.isSecureContext) return 'insecure';
  if ('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window) return 'ready';
  return isApplePhone() ? 'needs_install' : 'unsupported';
}

/** What a person calls this browser: "Chrome on Android". */
export function deviceName(userAgent: string = navigator.userAgent): string {
  const first = (names: [RegExp, string][]) => names.find(([test]) => test.test(userAgent))?.[1];
  const browser = first([
    [/Edg/, 'Edge'],
    [/OPR/, 'Opera'],
    [/SamsungBrowser/, 'Samsung Internet'],
    [/Firefox|FxiOS/, 'Firefox'],
    [/Chrome|CriOS/, 'Chrome'],
    [/Safari/, 'Safari'],
  ]);
  const system = first([
    [/iPhone/, 'iPhone'],
    [/iPad/, 'iPad'],
    [/Android/, 'Android'],
    [/Windows/, 'Windows'],
    [/Mac OS X/, 'Mac'],
    [/Linux|CrOS/, 'Linux'],
  ]);
  return `${browser ?? t('Browser')}${system ? t(' on {system}', { system }) : ''}`;
}

const base64Url = (data: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(data)))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');

const fromBase64Url = (text: string) =>
  Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));

async function subscription(): Promise<PushSubscription | null> {
  if (pushSupport() !== 'ready') return null;
  const registration = await navigator.serviceWorker.getRegistration('/');
  return (await registration?.pushManager.getSubscription()) ?? null;
}

/** The id the server knows this browser by, or null while it gets no notifications. */
export async function thisDeviceId(): Promise<string | null> {
  const sub = await subscription();
  if (!sub) return null;
  return base64Url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(sub.endpoint)));
}

/** Asks the person, subscribes this browser and tells the server. */
export async function turnOnPush(publicKey: string): Promise<PushDevicesResponse> {
  if ((await Notification.requestPermission()) !== 'granted') {
    throw new Error(t('Notifications are blocked for this site. Allow them in the browser’s site settings.'));
  }
  await navigator.serviceWorker.register('/sw.js');
  const { pushManager } = await navigator.serviceWorker.ready;
  // One made with another key (a restored or new installation) cannot be used by this server.
  await (await pushManager.getSubscription())?.unsubscribe();
  const sub = await pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: fromBase64Url(publicKey),
  });
  return api<PushDevicesResponse>('/api/notifications/devices', 'POST', {
    endpoint: sub.endpoint,
    p256dh: base64Url(sub.getKey('p256dh')!),
    auth: base64Url(sub.getKey('auth')!),
    name: deviceName(),
  });
}

/** Ends notifications for this browser, here and on the server. */
export async function turnOffPush(): Promise<PushDevicesResponse | null> {
  const id = await thisDeviceId();
  if (!id) return null;
  await (await subscription())?.unsubscribe();
  return api<PushDevicesResponse>(`/api/notifications/devices/${id}`, 'DELETE');
}

/** Follows a clicked notification to its page while Emberline is already open. */
export function onNotificationOpen(open: (path: string) => void): () => void {
  if (!('serviceWorker' in navigator)) return () => undefined;
  const listen = (event: MessageEvent) => {
    const data = event.data as { type?: unknown; path?: unknown } | null;
    if (data?.type === 'emberline:open' && typeof data.path === 'string') open(data.path);
  };
  navigator.serviceWorker.addEventListener('message', listen);
  return () => navigator.serviceWorker.removeEventListener('message', listen);
}
