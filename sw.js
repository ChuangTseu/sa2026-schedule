const CACHE_NAME = 'sa2026-schedule-v31';
const ASSETS = [
  './',
  './index.html',
  './styles.css?v=1.13.5',
  './app.js?v=1.13.5',
  './manifest.json',
  './icon.svg',
  './data/schedule.json',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.all(
        ASSETS.map((u) =>
          fetch(new Request(u, { cache: 'no-cache' }))
            .then((r) => (r.ok ? cache.put(u, r) : null))
            .catch(() => null)
        )
      )
    ).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);

  // Network-first with ETag revalidation (bypasses GitHub Pages 10-min HTTP max-age!)
  // and instant offline cache fallback when disconnected
  if (url.origin === self.location.origin) {
    event.respondWith(
      fetch(new Request(request, { cache: 'no-cache' }))
        .then((resp) => {
          if (resp && resp.ok) {
            const copy = resp.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return resp;
        })
        .catch(() => caches.match(request))
    );
  }
});
