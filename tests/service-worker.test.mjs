import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

test('service worker caches authenticated root app shell network-first, excludes auth routes and redirects, caches static assets, and purges caches on activate and sign-out message', async () => {
  const handlers = {};
  const deleted = [];
  const added = [];
  const cachesByName = new Map([
    ['zenith-cache-v3', new Map()],
    ['zenith-shell-v1', new Map()],
  ]);
  const origin = 'https://tracker.example';

  const getStore = (name) => {
    if (!cachesByName.has(name)) cachesByName.set(name, new Map());
    return cachesByName.get(name);
  };

  const caches = {
    open: async (name) => {
      const store = getStore(name);
      return {
        addAll: async (reqs) => {
          added.push(...reqs);
        },
        put: async (req, res) => {
          const key = typeof req === 'string' ? new URL(req, origin).href : req.url;
          store.set(key, res);
        },
      };
    },
    match: async (req, opts) => {
      const key = typeof req === 'string' ? new URL(req, origin).href : req.url;
      const store = cachesByName.get(opts?.cacheName);
      return store?.get(key);
    },
    keys: async () => [
      'zenith-cache-v1',
      'zenith-cache-v2',
      'zenith-cache-v3',
      'zenith-shell-v0',
      'zenith-shell-v1',
      'other-app',
    ],
    delete: async (key) => {
      deleted.push(key);
      cachesByName.delete(key);
      return true;
    },
  };

  class MockRequest {
    constructor(url, init) {
      this.url = String(url);
      this.credentials = init?.credentials;
      this.cache = init?.cache;
    }
  }

  let nextFetchBehavior = async (req) => ({
    ok: true,
    status: 200,
    redirected: req.url.endsWith('/redirected.js'),
    type: 'basic',
    headers: new Headers({ 'content-type': 'text/html; charset=utf-8' }),
    body: `html:${req.url}`,
    clone() {
      return { ...this };
    },
  });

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
    fetch: (req) => nextFetchBehavior(req),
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

  // Never cache auth routes (navigate or cors) or non-navigate root requests
  for (const path of [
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
  assert.equal(intercept('/', 'cors').responded, false);
  assert.equal(intercept('/', 'cors', 'POST').responded, false);
  assert.equal(intercept('/?_rsc=abcd', 'cors').responded, false);
  assert.equal(intercept('/?code=pkce-code', 'navigate').responded, false);
  assert.equal(
    intercept('/_next/static/chunk.js', 'cors', 'GET', 'https://other.example').responded,
    false
  );

  // Redirected root navigation (e.g. 307 to /login) must NOT be cached
  nextFetchBehavior = async () => ({
    ok: true,
    status: 200,
    redirected: true,
    type: 'basic',
    headers: new Headers({ 'content-type': 'text/html' }),
    clone() {
      return { ...this };
    },
  });
  const redirectedNav = intercept('/', 'navigate');
  assert.equal(redirectedNav.responded, true);
  await redirectedNav.result;
  assert.equal(cachesByName.get('zenith-shell-v1').size, 0);

  // 500 error root navigation must NOT be cached
  nextFetchBehavior = async () => ({
    ok: false,
    status: 500,
    redirected: false,
    type: 'basic',
    headers: new Headers({ 'content-type': 'text/html' }),
    clone() {
      return { ...this };
    },
  });
  const errorNav = intercept('/', 'navigate');
  assert.equal(errorNav.responded, true);
  await errorNav.result;
  assert.equal(cachesByName.get('zenith-shell-v1').size, 0);

  // Authenticated 200 HTML navigation to / caches the app shell in zenith-shell-v1
  nextFetchBehavior = async (req) => ({
    ok: true,
    status: 200,
    redirected: false,
    type: 'basic',
    headers: new Headers({ 'content-type': 'text/html; charset=utf-8' }),
    body: `shell:${req.url}`,
    clone() {
      return { ...this };
    },
  });
  const okNav = intercept('/', 'navigate');
  assert.equal(okNav.responded, true);
  const okRes = await okNav.result;
  assert.equal(okRes.status, 200);
  assert.equal(cachesByName.get('zenith-shell-v1').has(`${origin}/`), true);

  // Offline navigation to / or /?tab=week falls back to cached shell
  nextFetchBehavior = async () => {
    throw new TypeError('Failed to fetch');
  };
  const offlineNav = intercept('/?tab=week', 'navigate');
  assert.equal(offlineNav.responded, true);
  const offlineRes = await offlineNav.result;
  assert.equal(offlineRes.body, `shell:${origin}/`);

  // CLEAR_APP_SHELL message purges zenith-shell-v1
  let clearPromise;
  handlers.message({
    data: { type: 'CLEAR_APP_SHELL' },
    waitUntil(p) {
      clearPromise = p;
    },
  });
  await clearPromise;
  assert.equal(deleted.includes('zenith-shell-v1'), true);
  assert.equal(cachesByName.has('zenith-shell-v1'), false);

  // Cache static assets and public icons in zenith-cache-v3
  nextFetchBehavior = async (req) => ({
    ok: true,
    status: 200,
    redirected: req.url.endsWith('/redirected.js'),
    type: 'basic',
    clone() {
      return { ...this };
    },
  });
  const staticHit = intercept('/_next/static/app.js', 'cors');
  assert.equal(staticHit.responded, true);
  assert.equal((await staticHit.result).ok, true);
  assert.equal(cachesByName.get('zenith-cache-v3').has(`${origin}/_next/static/app.js`), true);

  // Skip caching redirected static responses
  const redirectedHit = intercept('/_next/static/redirected.js', 'cors');
  assert.equal(redirectedHit.responded, true);
  await redirectedHit.result;
  assert.equal(
    cachesByName.get('zenith-cache-v3').has(`${origin}/_next/static/redirected.js`),
    false
  );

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

  // Activate removes only older zenith-cache-* and zenith-shell-* versions
  deleted.length = 0;
  let activatePromise;
  handlers.activate({
    waitUntil(v) {
      activatePromise = v;
    },
  });
  await activatePromise;
  assert.deepEqual(deleted, ['zenith-cache-v1', 'zenith-cache-v2', 'zenith-shell-v0']);
});
