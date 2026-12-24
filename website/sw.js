// The Slip Lab service worker: makes the site installable and shows push
// alerts. It deliberately caches nothing, so boards and picks are always live.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

self.addEventListener('push', event => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { body: event.data ? event.data.text() : '' }; }
  event.waitUntil(self.registration.showNotification(data.title || 'The Slip Lab', {
    body: data.body || '', icon: '/icons/icon-192.png', badge: '/icons/badge-96.png',
    tag: data.tag || 'tsl', data: { url: data.url || '/free-picks.html' }
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || '/', self.location.origin).href;
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(windows => {
    for (const w of windows) if (w.url === url && 'focus' in w) return w.focus();
    return self.clients.openWindow(url);
  }));
});
