const CACHE_NAME = 'zenith-cache-v4';
const OFFLINE_URL = '/offline.html';
const PUBLIC_ASSETS = new Set([
  '/manifest.webmanifest',
  '/icon-192.png',
  '/icon-512.png',
  '/apple-icon.png',
  OFFLINE_URL,
]);
const NO_CACHE_PATHS = new Set(['/', '/login', '/register', '/forgot-password', '/reset-password']);

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      await cache.addAll(
        [...PUBLIC_ASSETS].map(
          (path) =>
            new Request(new URL(path, self.location.origin), {
              credentials: 'omit',
              cache: 'reload',
            })
        )
      );
      await self.skipWaiting();
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith('zenith-cache-') && key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      );
      await self.clients.claim();
    })()
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;

  // Network-first for navigation requests with static offline fallback; never cache HTML responses
  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          return await fetch(request);
        } catch {
          const cachedOffline = await caches.match(OFFLINE_URL, { cacheName: CACHE_NAME });
          if (cachedOffline) return cachedOffline;
          return new Response('Offline', {
            status: 503,
            statusText: 'Service Unavailable',
            headers: { 'Content-Type': 'text/plain; charset=utf-8' },
          });
        }
      })()
    );
    return;
  }

  // Never cache authenticated app HTML or auth flow routes
  if (NO_CACHE_PATHS.has(url.pathname) || url.pathname.startsWith('/auth/')) {
    return;
  }

  if (!url.pathname.startsWith('/_next/static/') && !PUBLIC_ASSETS.has(url.pathname)) return;

  event.respondWith(
    (async () => {
      const cached = await caches.match(request, { cacheName: CACHE_NAME });
      if (cached) return cached;

      const response = await fetch(request);
      if (response.ok && !response.redirected) {
        const cache = await caches.open(CACHE_NAME);
        await cache.put(request, response.clone()).catch(() => {});
      }
      return response;
    })()
  );
});
