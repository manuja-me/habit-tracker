import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

function createServiceWorkerHarness({ fetchImpl } = {}) {
  const handlers = {};
  const deleted = [];
  const added = [];
  const stored = new Map();
  const origin = 'https://tracker.example';
  const cacheObj = {
    addAll: async (reqs) => {
      added.push(...reqs);
      for (const req of reqs) {
        if (new URL(req.url).pathname === '/offline.html') {
          stored.set(req.url, {
            ok: true,
            status: 200,
            headers: { 'content-type': 'text/html' },
            body: 'offline-page',
          });
        }
      }
    },
    put: async (req, res) => {
      stored.set(req.url, res);
    },
  };
  const caches = {
    open: async (name) => {
      assert.equal(name, 'zenith-cache-v4');
      return cacheObj;
    },
    match: async (req, opts) => {
      assert.equal(opts?.cacheName, 'zenith-cache-v4');
      const key = typeof req === 'string' ? `${origin}${req}` : req.url;
      return stored.get(key);
    },
    keys: async () => [
      'zenith-cache-v1',
      'zenith-cache-v2',
      'zenith-cache-v3',
      'zenith-cache-v4',
      'other-app',
    ],
    delete: (key) => deleted.push(key),
  };

  class MockRequest {
    constructor(url, init) {
      this.url = String(url);
      this.credentials = init?.credentials;
      this.cache = init?.cache;
    }
  }

  class MockResponse {
    constructor(body, init = {}) {
      this.body = body;
      this.status = init.status ?? 200;
      this.statusText = init.statusText ?? 'OK';
      this.headers = init.headers ?? {};
      this.ok = this.status >= 200 && this.status < 300;
    }
  }

  runInNewContext(readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8'), {
    self: {
      location: { origin },
      addEventListener: (type, fn) => {
        handlers[type] = fn;
      },
      skipWaiting: async () => {},
      clients: { claim: async () => {} },
    },
    URL,
    Request: MockRequest,
    Response: MockResponse,
    caches,
    fetch:
      fetchImpl ??
      (async (req) => ({
        ok: true,
        status: 200,
        url: req.url,
        redirected: req.url.endsWith('/redirected.js'),
        clone() {
          return { ...this };
        },
      })),
  });

  function intercept(path, mode = 'cors', method = 'GET', reqOrigin = origin) {
    let result;
    let responded = false;
    handlers.fetch({
      request: { url: reqOrigin + path, mode, method },
      respondWith(value) {
        responded = true;
        result = value;
      },
    });
    return { responded, result };
  }

  async function runInstall() {
    let installPromise;
    handlers.install({
      waitUntil(v) {
        installPromise = v;
      },
    });
    await installPromise;
  }

  async function runActivate() {
    let activatePromise;
    handlers.activate({
      waitUntil(v) {
        activatePromise = v;
      },
    });
    await activatePromise;
  }

  return { origin, handlers, deleted, added, stored, intercept, runInstall, runActivate };
}

test('service worker uses zenith-cache-v4, precaches /offline.html, never caches HTML or auth routes, caches static assets, and purges old caches', async () => {
  const { origin, deleted, added, stored, intercept, runInstall, runActivate } =
    createServiceWorkerHarness();

  // Install precaches public assets including /offline.html without credentials
  await runInstall();
  assert.ok(added.length > 0);
  const precachedPaths = added.map((req) => new URL(req.url).pathname);
  assert.ok(precachedPaths.includes('/offline.html'), 'install must precache /offline.html');
  for (const req of added) {
    assert.equal(req.credentials, 'omit');
    assert.equal(req.cache, 'reload');
  }

  // Navigate requests use network-first and NEVER cache authenticated HTML or auth routes
  for (const path of [
    '/',
    '/login',
    '/register',
    '/forgot-password',
    '/reset-password',
    '/auth/callback',
    '/auth/confirm',
  ]) {
    const navHit = intercept(path, 'navigate');
    assert.equal(navHit.responded, true, `${path} navigate must be handled network-first`);
    const navRes = await navHit.result;
    assert.equal(navRes.ok, true);
    assert.equal(
      stored.has(`${origin}${path}`),
      false,
      `${path} navigate response must never be stored in SW cache`
    );

    assert.equal(intercept(path, 'cors').responded, false, `${path} cors must bypass SW cache`);
  }

  assert.equal(intercept('/', 'cors', 'POST').responded, false);
  assert.equal(intercept('/?_rsc=abcd', 'cors').responded, false);
  assert.equal(
    intercept('/_next/static/chunk.js', 'cors', 'GET', 'https://other.example').responded,
    false
  );

  // Cache static assets and public icons
  const staticHit = intercept('/_next/static/app.js', 'cors');
  assert.equal(staticHit.responded, true);
  assert.equal((await staticHit.result).ok, true);
  assert.equal(stored.has(`${origin}/_next/static/app.js`), true);

  // Skip caching redirected responses
  const redirectedHit = intercept('/_next/static/redirected.js', 'cors');
  assert.equal(redirectedHit.responded, true);
  await redirectedHit.result;
  assert.equal(stored.has(`${origin}/_next/static/redirected.js`), false);

  // Activate removes only older zenith-cache-* versions
  await runActivate();
  assert.deepEqual(deleted, ['zenith-cache-v1', 'zenith-cache-v2', 'zenith-cache-v3']);
});

test('service worker serves cached /offline.html when navigation fails offline and falls back to 503 if uncached', async () => {
  const offlineHarness = createServiceWorkerHarness({
    fetchImpl: async () => {
      throw new TypeError('Failed to fetch');
    },
  });

  // Before install (cache empty), offline navigation returns 503 plain text
  const uncachedNav = offlineHarness.intercept('/', 'navigate');
  assert.equal(uncachedNav.responded, true);
  const uncachedRes = await uncachedNav.result;
  assert.equal(uncachedRes.status, 503);

  // After install (/offline.html precached), offline navigation serves /offline.html
  await offlineHarness.runInstall();
  const cachedNav = offlineHarness.intercept('/', 'navigate');
  assert.equal(cachedNav.responded, true);
  const cachedRes = await cachedNav.result;
  assert.equal(cachedRes.status, 200);
  assert.equal(cachedRes.body, 'offline-page');
  assert.equal(
    offlineHarness.stored.has(`${offlineHarness.origin}/`),
    false,
    'failed navigation must not cache /'
  );
});
