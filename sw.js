// Service worker for the PHFR SOP Challenge Hub. Bump CACHE_VERSION when shipping changes.
const CACHE_VERSION = 'phfr-hub-v10';
const APP_SHELL = [
  './',
  './index.html',
  './styles.css',
  './js/app.js',
  './data/sops.js',
  './data/questions.js',
  './data/questions-2.js',
  './data/banks-county-mom.js',
  './data/banks-county-2.js',
  './manifest.json',
  './assets/dept-logo.png',
  './assets/icon-192.png',
  './assets/icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_VERSION).then((c) => c.addAll(APP_SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE_VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((cached) => cached || fetch(req).then((resp) => {
      const copy = resp.clone();
      caches.open(CACHE_VERSION).then((c) => c.put(req, copy));
      return resp;
    }).catch(() => (req.mode === 'navigate' ? caches.match('./index.html') : new Response('Offline', { status: 503 }))))
  );
});
