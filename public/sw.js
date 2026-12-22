// Phone alerts for the Outreach app. It only shows notifications and opens the right page on a tap:
// no pages or lead data are ever stored on the device by this file.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let m = {};
  try {
    m = event.data ? event.data.json() : {};
  } catch {
    /* show the fallback below: iOS needs every push to show something */
  }
  const work = [
    self.registration.showNotification(m.title || 'Outreach', {
      body: m.body || 'Open the app to see what needs you.',
      tag: m.tag || 'outreach',
      renotify: true,
      icon: '/icon-192.png?v=2',
      badge: '/icon-192.png?v=2',
      data: { url: m.url || '/' },
    }),
  ];
  if (typeof m.badge === 'number' && self.navigator.setAppBadge) work.push(m.badge > 0 ? self.navigator.setAppBadge(m.badge) : self.navigator.clearAppBadge());
  event.waitUntil(Promise.all(work.map((p) => Promise.resolve(p).catch(() => undefined))));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  // Only ever open this app's own pages.
  const target = new URL(event.notification.data?.url || '/', self.location.origin);
  const url = target.origin === self.location.origin ? target.href : self.location.origin;
  event.waitUntil(
    (async () => {
      const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const c of open) {
        try {
          await c.focus();
          await c.navigate(url);
          return;
        } catch {
          /* fall through to a new window */
        }
      }
      await self.clients.openWindow(url);
    })(),
  );
});
