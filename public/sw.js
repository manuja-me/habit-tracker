const CACHE_NAME = 'zenith-cache-v3';
const SHELL_CACHE_NAME = 'zenith-shell-v1';
const SHELL_CACHE_PATH = '/';
const PUBLIC_ASSETS = new Set([
  '/manifest.webmanifest',
  '/icon-192.png',
  '/icon-512.png',
  '/apple-icon.png',
]);
const NO_CACHE_PATHS = new Set(['/login', '/register', '/forgot-password', '/reset-password']);

function createShellCacheRequest() {
  return new Request(new URL(SHELL_CACHE_PATH, self.location.origin));
}

function isCacheableShellResponse(response) {
  if (!response || response.status !== 200 || !response.ok) return false;
  if (response.redirected || response.type === 'opaqueredirect') return false;
  const contentType = response.headers?.get?.('content-type');
  if (contentType && !contentType.toLowerCase().includes('text/html')) return false;
  return true;
}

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
          .filter(
            (key) =>
              (key.startsWith('zenith-cache-') && key !== CACHE_NAME) ||
              (key.startsWith('zenith-shell-') && key !== SHELL_CACHE_NAME)
          )
          .map((key) => caches.delete(key))
      );
      await self.clients.claim();
    })()
  );
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'CLEAR_APP_SHELL') {
    const clearPromise = caches.delete(SHELL_CACHE_NAME).catch(() => {});
    if (typeof event.waitUntil === 'function') {
      event.waitUntil(clearPromise);
    }
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;

  // Never cache auth flow routes
  if (NO_CACHE_PATHS.has(url.pathname) || url.pathname.startsWith('/auth/')) {
    return;
  }

  // Network-first app shell caching for authenticated root navigations only
  if (request.mode === 'navigate') {
    if (url.pathname !== '/' || url.searchParams.has('code')) {
      return;
    }

    event.respondWith(
      (async () => {
        const shellKey = createShellCacheRequest();
        try {
          const response = await fetch(request);
          if (isCacheableShellResponse(response)) {
            const shellCache = await caches.open(SHELL_CACHE_NAME);
            await shellCache.put(shellKey, response.clone()).catch(() => {});
          }
          return response;
        } catch (err) {
          const cachedShell = await caches.match(shellKey, { cacheName: SHELL_CACHE_NAME });
          if (cachedShell) return cachedShell;
          throw err;
        }
      })()
    );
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
