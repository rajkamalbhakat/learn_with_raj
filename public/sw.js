// Shows a friendly page when there is no internet. It keeps no copy of the site itself, so everyone,
// including people who installed the app, always gets the newest version.
const CACHE   = 'offline-1'; // change the number when offline.html changes
const OFFLINE = '/offline.html';

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.add(new Request(OFFLINE, { cache: 'reload' }))));
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys()
    .then(names => Promise.all(names.filter(name => name !== CACHE).map(name => caches.delete(name))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', event => {
  const { pathname } = new URL(event.request.url);
  // Only page loads. The API and Google's login pages (/__/) must never pass through here.
  if (event.request.mode !== 'navigate' || pathname.startsWith('/api/') || pathname.startsWith('/__/')) return;
  event.respondWith(fetch(event.request).catch(() => caches.match(OFFLINE)));
});
