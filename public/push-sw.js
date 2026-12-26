/* Nawa Background Web Push Service Worker Handler */
self.addEventListener('push', (event) => {
  let payload = {
    title: 'نواة',
    body: 'لديك رسالة أو تذكير جديد من نواة.',
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag: 'nawa-notification',
    url: '/',
    silent: false,
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      payload = {
        ...payload,
        ...parsed,
      };
    } catch {
      payload.body = event.data.text() || payload.body;
    }
  }

  const isSilent = Boolean(payload.silent);
  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: payload.icon,
      badge: payload.badge,
      tag: payload.tag,
      dir: 'rtl',
      lang: 'ar',
      silent: isSilent,
      vibrate: isSilent ? undefined : [180, 90, 180],
      data: { url: payload.url || '/' },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || '/';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if (client.url.includes(self.location.origin) && 'focus' in client) {
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});
