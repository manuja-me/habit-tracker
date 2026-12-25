import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

test('service worker uses zenith-cache-v3, never caches HTML or auth routes, caches static assets, and purges old caches', async () => {
  const handlers = {};
  const deleted = [];
  const added = [];
  const stored = new Map();
  const origin = 'https://tracker.example';
  const cacheObj = {
    addAll: async (reqs) => {
      added.push(...reqs);
    },
    put: async (req, res) => {
      stored.set(req.url, res);
    },
  };
  const caches = {
    open: async (name) => {
      assert.equal(name, 'zenith-cache-v3');
      return cacheObj;
    },
    match: async (req, opts) => {
      assert.equal(opts?.cacheName, 'zenith-cache-v3');
      return stored.get(req.url);
    },
    keys: async () => ['zenith-cache-v1', 'zenith-cache-v2', 'zenith-cache-v3', 'other-app'],
    delete: (key) => deleted.push(key),
  };

  class MockRequest {
    constructor(url, init) {
      this.url = String(url);
      this.credentials = init?.credentials;
      this.cache = init?.cache;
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
    caches,
    fetch: async (req) => ({
      ok: true,
      redirected: req.url.endsWith('/redirected.js'),
      clone() {
        return { ...this };
      },
    }),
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

  // Never cache HTML or auth routes
  for (const path of [
    '/',
    '/login',
    '/register',
    '/forgot-password',
    '/reset-password',
    '/auth/callback',
    '/auth/confirm',
  ]) {
    assert.equal(
      intercept(path, 'navigate').responded,
      false,
      `${path} navigate must bypass SW cache`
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

  // Install precaches public assets without credentials
  let installPromise;
  handlers.install({
    waitUntil(v) {
      installPromise = v;
    },
  });
  await installPromise;
  assert.ok(added.length > 0);
  for (const req of added) {
    assert.equal(req.credentials, 'omit');
    assert.equal(req.cache, 'reload');
  }

  // Activate removes only older zenith-cache-* versions
  let activatePromise;
  handlers.activate({
    waitUntil(v) {
      activatePromise = v;
    },
  });
  await activatePromise;
  assert.deepEqual(deleted, ['zenith-cache-v1', 'zenith-cache-v2']);
});
