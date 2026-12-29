const CACHE_NAME = 'zenith-cache-v4';
const SHELL_CACHE_NAME = 'zenith-shell-v1';
const SHELL_CACHE_PATH = '/';
const OFFLINE_URL = '/offline.html';
const PUBLIC_ASSETS = new Set([
  '/manifest.webmanifest',
  '/icon-192.png',
  '/icon-512.png',
  '/apple-icon.png',
  OFFLINE_URL,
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

async function offlineFallbackResponse() {
  const cachedOffline = await caches.match(OFFLINE_URL, { cacheName: CACHE_NAME });
  if (cachedOffline) return cachedOffline;
  return new Response('Offline', {
    status: 503,
    statusText: 'Service Unavailable',
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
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

  // Network-first for navigation requests:
  // - Authenticated root ('/' without OAuth '?code=') caches 200 non-redirected HTML in SHELL_CACHE_NAME
  //   and falls back to cached shell -> /offline.html -> 503 when offline.
  // - All other navigations (auth routes, OAuth callbacks, etc.) are never cached and fall back
  //   to /offline.html -> 503 when offline.
  if (request.mode === 'navigate') {
    const isCacheableRootNav = url.pathname === '/' && !url.searchParams.has('code');

    if (isCacheableRootNav) {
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
          } catch {
            const cachedShell = await caches.match(shellKey, { cacheName: SHELL_CACHE_NAME });
            if (cachedShell) return cachedShell;
            return offlineFallbackResponse();
          }
        })()
      );
      return;
    }

    event.respondWith(
      (async () => {
        try {
          return await fetch(request);
        } catch {
          return offlineFallbackResponse();
        }
      })()
    );
    return;
  }

  // Never cache auth flow routes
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
