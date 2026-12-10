
const CACHE_NAME = 'ihsan-sweets-supplies-v109';
// Derive the base path from the registered scope so the same PWA works on
// GitHub Pages (/retail-wholesale-erp/) and Vercel (/) without path rewrites.
const APP_PREFIX = new URL('./', self.registration.scope).pathname;

const APP_FILES = [
  APP_PREFIX,
  `${APP_PREFIX}index.html`,
  `${APP_PREFIX}demo.html`,
  `${APP_PREFIX}manifest.json`,
  `${APP_PREFIX}icon.svg`,
  `${APP_PREFIX}etihad-icon-192.jpg`,
  `${APP_PREFIX}etihad-brand-192-v3.jpg`,
  `${APP_PREFIX}etihad-prime-logo.svg`,
  `${APP_PREFIX}ihsan-sweets-logo.png`,
  `${APP_PREFIX}ihsan-reference-theme.css?v=8`,
  `${APP_PREFIX}ihsan-professional-final.css?v=2`
];

// Install the new application cache.
self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(APP_FILES))
      .then(() => self.skipWaiting())
  );
});

// Activate the new version and remove previous branded application caches.
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys
          .filter(key =>
            (key.startsWith('etihad-traders-') || key.startsWith('etihad-prime-supplies-') || key.startsWith('ihsan-sweets-supplies-')) &&
            key !== CACHE_NAME
          )
          .map(key => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

// Network-first strategy: use the latest version online,
// but retain cached files for offline access.
self.addEventListener('fetch', event => {
  const request = event.request;

  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  if (
    url.origin !== self.location.origin ||
    !url.pathname.startsWith(APP_PREFIX)
  ) return;

  event.respondWith(
    fetch(new Request(request, { cache: request.mode === 'navigate' ? 'no-store' : 'default' }))
      .then(response => {
        if (response.ok && response.type === 'basic') {
          const copy = response.clone();

          caches.open(CACHE_NAME)
            .then(cache => cache.put(request, copy));
        }

        return response;
      })
      .catch(async () => {
        const cached = await caches.match(request);

        if (cached) return cached;

        if (request.mode === 'navigate') {
          return caches.match(`${APP_PREFIX}index.html`);
        }

        return new Response('File unavailable offline', {
          status: 503,
          statusText: 'Offline'
        });
      })
  );
});
