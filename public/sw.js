const CDN = 'https://cdn.jsdelivr.net/npm/';
const SHELL = ['/', '/manifest.json', '/icon-192.png', CDN + 'react@18.3.1/umd/react.production.min.js', CDN + 'react-dom@18.3.1/umd/react-dom.production.min.js', CDN + 'htm@3.1.1/dist/htm.js'];
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open('kb1').then(c => c.addAll(SHELL))); });
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || !SHELL.some(u => new URL(u, location).href === e.request.url)) return;
  // network first so updates arrive; cache when offline
  e.respondWith(fetch(e.request).then(r => { const copy = r.clone(); caches.open('kb1').then(c => c.put(e.request.url, copy)); return r; }).catch(() => caches.match(e.request.url)));
});
self.addEventListener('push', e => { const d = e.data.json(); e.waitUntil(self.registration.showNotification(d.title, { body: d.body, icon: '/icon-192.png', tag: 'wicket', renotify: true })); });
self.addEventListener('notificationclick', e => { e.notification.close(); e.waitUntil(clients.openWindow('/')); });
