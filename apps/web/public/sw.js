/*
 * Shows notifications while Emberline is closed and opens the run they are about. It keeps no copy of
 * the app: every page load comes from the server, so an update is never hidden by an old cache.
 */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

/** Only a page of Emberline itself, whatever a message says. */
const ownPath = (path) => {
  try {
    const url = new URL(path, self.location.origin);
    return url.origin === self.location.origin ? url.pathname + url.search : '/';
  } catch {
    return '/';
  }
};

self.addEventListener('push', (event) => {
  let message = {};
  try {
    message = event.data.json();
  } catch {
    // A browser wants a notification for every push, so an unreadable one still says something.
  }
  event.waitUntil(
    self.registration.showNotification(message.title || 'Emberline', {
      body: message.body || 'Open Emberline to see what is new.',
      tag: message.tag,
      // The same run asking again is news again.
      renotify: Boolean(message.tag),
      icon: '/icon-192.png',
      badge: '/badge-96.png',
      data: { path: ownPath(message.path || '/') },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const path = ownPath(event.notification.data?.path || '/');
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const open = windows.find((w) => w.visibilityState === 'visible') ?? windows[0];
      if (!open) return self.clients.openWindow(path);
      // Refused in some browsers when the system is slow to hand over the click; the page still moves.
      await open.focus().catch(() => undefined);
      open.postMessage({ type: 'emberline:open', path });
    })(),
  );
});
