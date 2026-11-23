// Self-destroying Service Worker to purge any stale Workbox precache in the browser
self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      try {
        const cacheNames = await caches.keys();
        await Promise.all(cacheNames.map((name) => caches.delete(name)));
      } catch (e) {
        // ignore cache deletion errors
      }
      try {
        await self.registration.unregister();
      } catch (e) {
        // ignore unregister errors
      }
      try {
        const clients = await self.clients.matchAll({
          type: 'window',
          includeUncontrolled: true,
        });
        for (const client of clients) {
          if (client.url && 'navigate' in client) {
            await client.navigate(client.url);
          }
        }
      } catch (e) {
        // ignore client navigation errors
      }
    })()
  );
});

self.addEventListener('fetch', (event) => {
  // Always bypass cache and go straight to network
  event.respondWith(fetch(event.request));
});
