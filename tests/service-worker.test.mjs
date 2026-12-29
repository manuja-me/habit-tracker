import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

function createServiceWorkerHarness({ fetchImpl } = {}) {
  const handlers = {};
  const deleted = [];
  const added = [];
  const cachesByName = new Map([
    ['zenith-cache-v4', new Map()],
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
          for (const req of reqs) {
            if (new URL(req.url).pathname === '/offline.html') {
              store.set(req.url, {
                ok: true,
                status: 200,
                headers: new Headers({ 'content-type': 'text/html' }),
                body: 'offline-page',
              });
            }
          }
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
      'zenith-cache-v4',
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

  class MockResponse {
    constructor(body, init = {}) {
      this.body = body;
      this.status = init.status ?? 200;
      this.statusText = init.statusText ?? 'OK';
      this.headers = init.headers ?? {};
      this.ok = this.status >= 200 && this.status < 300;
    }
  }

  let currentFetch =
    fetchImpl ??
    (async (req) => ({
      ok: true,
      status: 200,
      url: req.url,
      redirected: req.url.endsWith('/redirected.js'),
      type: 'basic',
      headers: new Headers({ 'content-type': 'text/html; charset=utf-8' }),
      body: `html:${req.url}`,
      clone() {
        return { ...this };
      },
    }));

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
    fetch: (req) => currentFetch(req),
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

  return {
    origin,
    handlers,
    deleted,
    added,
    cachesByName,
    setFetch(fn) {
      currentFetch = fn;
    },
    intercept,
    runInstall,
    runActivate,
  };
}

test('service worker uses zenith-cache-v4, precaches /offline.html, caches authenticated root app shell network-first, excludes auth routes and redirects, caches static assets, and purges old caches and sign-out shell', async () => {
  const {
    origin,
    handlers,
    deleted,
    added,
    cachesByName,
    setFetch,
    intercept,
    runInstall,
    runActivate,
  } = createServiceWorkerHarness();

  // Install precaches public assets including /offline.html without credentials
  await runInstall();
  assert.ok(added.length > 0);
  const precachedPaths = added.map((req) => new URL(req.url).pathname);
  assert.ok(precachedPaths.includes('/offline.html'), 'install must precache /offline.html');
  for (const req of added) {
    assert.equal(req.credentials, 'omit');
    assert.equal(req.cache, 'reload');
  }

  // Auth routes use network-first on navigate and NEVER store responses in any cache
  for (const path of [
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
      cachesByName.get('zenith-cache-v4').has(`${origin}${path}`),
      false,
      `${path} navigate response must never be stored in static cache`
    );
    assert.equal(
      cachesByName.get('zenith-shell-v1').size,
      0,
      `${path} navigate response must never be stored in shell cache`
    );

    assert.equal(intercept(path, 'cors').responded, false, `${path} cors must bypass SW cache`);
  }

  // OAuth callback on /?code=... uses network-first on navigate without caching in shell cache
  const pkceNav = intercept('/?code=pkce-code', 'navigate');
  assert.equal(pkceNav.responded, true);
  await pkceNav.result;
  assert.equal(cachesByName.get('zenith-shell-v1').size, 0);

  // Non-navigate requests to /, POST, RSC, and cross-origin static assets bypass SW
  assert.equal(intercept('/', 'cors').responded, false);
  assert.equal(intercept('/', 'cors', 'POST').responded, false);
  assert.equal(intercept('/?_rsc=abcd', 'cors').responded, false);
  assert.equal(
    intercept('/_next/static/chunk.js', 'cors', 'GET', 'https://other.example').responded,
    false
  );

  // Redirected root navigation (e.g. 307 to /login) must NOT be cached
  setFetch(async () => ({
    ok: true,
    status: 200,
    redirected: true,
    type: 'basic',
    headers: new Headers({ 'content-type': 'text/html' }),
    clone() {
      return { ...this };
    },
  }));
  const redirectedNav = intercept('/', 'navigate');
  assert.equal(redirectedNav.responded, true);
  await redirectedNav.result;
  assert.equal(cachesByName.get('zenith-shell-v1').size, 0);

  // 500 error root navigation must NOT be cached
  setFetch(async () => ({
    ok: false,
    status: 500,
    redirected: false,
    type: 'basic',
    headers: new Headers({ 'content-type': 'text/html' }),
    clone() {
      return { ...this };
    },
  }));
  const errorNav = intercept('/', 'navigate');
  assert.equal(errorNav.responded, true);
  await errorNav.result;
  assert.equal(cachesByName.get('zenith-shell-v1').size, 0);

  // Authenticated 200 HTML navigation to / caches the app shell in zenith-shell-v1
  setFetch(async (req) => ({
    ok: true,
    status: 200,
    redirected: false,
    type: 'basic',
    headers: new Headers({ 'content-type': 'text/html; charset=utf-8' }),
    body: `shell:${req.url}`,
    clone() {
      return { ...this };
    },
  }));
  const okNav = intercept('/', 'navigate');
  assert.equal(okNav.responded, true);
  const okRes = await okNav.result;
  assert.equal(okRes.status, 200);
  assert.equal(cachesByName.get('zenith-shell-v1').has(`${origin}/`), true);

  // Offline navigation to / or /?tab=week falls back to cached authenticated shell
  setFetch(async () => {
    throw new TypeError('Failed to fetch');
  });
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

  // After sign-out clears zenith-shell-v1, offline navigation falls back to /offline.html
  const postSignOutOfflineNav = intercept('/', 'navigate');
  assert.equal(postSignOutOfflineNav.responded, true);
  const postSignOutRes = await postSignOutOfflineNav.result;
  assert.equal(postSignOutRes.status, 200);
  assert.equal(postSignOutRes.body, 'offline-page');

  // Cache static assets and public icons in zenith-cache-v4
  setFetch(async (req) => ({
    ok: true,
    status: 200,
    redirected: req.url.endsWith('/redirected.js'),
    type: 'basic',
    clone() {
      return { ...this };
    },
  }));
  const staticHit = intercept('/_next/static/app.js', 'cors');
  assert.equal(staticHit.responded, true);
  assert.equal((await staticHit.result).ok, true);
  assert.equal(cachesByName.get('zenith-cache-v4').has(`${origin}/_next/static/app.js`), true);

  // Skip caching redirected static responses
  const redirectedHit = intercept('/_next/static/redirected.js', 'cors');
  assert.equal(redirectedHit.responded, true);
  await redirectedHit.result;
  assert.equal(
    cachesByName.get('zenith-cache-v4').has(`${origin}/_next/static/redirected.js`),
    false
  );

  // Activate removes only older zenith-cache-* and zenith-shell-* versions
  deleted.length = 0;
  await runActivate();
  assert.deepEqual(deleted, [
    'zenith-cache-v1',
    'zenith-cache-v2',
    'zenith-cache-v3',
    'zenith-shell-v0',
  ]);
});

test('service worker serves cached /offline.html when navigation fails offline without a cached shell and falls back to 503 if uncached', async () => {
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
    offlineHarness.cachesByName.get('zenith-cache-v4').has(`${offlineHarness.origin}/`),
    false,
    'failed navigation must not cache /'
  );
  assert.equal(
    offlineHarness.cachesByName.get('zenith-shell-v1').has(`${offlineHarness.origin}/`),
    false,
    'failed navigation must not populate shell cache'
  );
});
