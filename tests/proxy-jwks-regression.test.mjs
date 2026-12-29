import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { registerHooks } from 'node:module';
import test from 'node:test';

let currentRequestCookies = [];

globalThis.__jwksRegressionHooks = {
  getCookies: () => currentRequestCookies,
  setCookie: (name, value) => {
    const idx = currentRequestCookies.findIndex((c) => c.name === name);
    if (idx >= 0) currentRequestCookies[idx] = { name, value };
    else currentRequestCookies.push({ name, value });
  },
};

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'next/server') {
      return nextResolve('next/server.js', context);
    }
    if (specifier === 'next/headers') {
      return {
        url: `data:text/javascript,${encodeURIComponent(`
          export async function cookies() {
            return {
              getAll() {
                return globalThis.__jwksRegressionHooks.getCookies();
              },
              set(name, value) {
                globalThis.__jwksRegressionHooks.setCookie(name, value);
              },
            };
          }
        `)}`,
        shortCircuit: true,
      };
    }
    if (specifier.startsWith('@/')) {
      const targetUrl = new URL(`../src/${specifier.slice(2)}.ts`, import.meta.url).href;
      return { url: targetUrl, shortCircuit: true };
    }
    try {
      return nextResolve(specifier, context);
    } catch (error) {
      if (!specifier.startsWith('.') || specifier.endsWith('.ts')) throw error;
      return nextResolve(`${specifier}.ts`, context);
    }
  },
});

const { NextRequest } = await import('next/server');
const { proxy } = await import('../src/proxy.ts');
const { loadInitialHabitData } = await import('../src/lib/server/habit-data.ts');
const { clearCachedJwks, getCachedJwks, JWKS_CACHE_TTL_MS } =
  await import('../src/lib/supabase/jwks-cache.ts');

const USER_ID = '11111111-1111-4111-8111-111111111111';
const ANON_KEY = 'test-anon-key-asymmetric';

function generateEs256KeyPair(kid) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', {
    namedCurve: 'P-256',
  });
  const jwk = publicKey.export({ format: 'jwk' });
  return {
    kid,
    privateKey,
    publicJwk: {
      ...jwk,
      kid,
      alg: 'ES256',
      use: 'sig',
      key_ops: ['verify'],
    },
  };
}

function signEs256Jwt({ keyPair, sub = USER_ID, expiresInSec = 3600 }) {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: 'ES256', typ: 'JWT', kid: keyPair.kid };
  const payload = {
    aud: 'authenticated',
    exp: now + expiresInSec,
    iat: now,
    sub,
    email: 'alex@example.com',
    role: 'authenticated',
    session_id: '22222222-2222-4222-8222-222222222222',
  };
  const encodedHeader = Buffer.from(JSON.stringify(header)).toString('base64url');
  const encodedPayload = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signingInput = `${encodedHeader}.${encodedPayload}`;
  const signature = crypto.sign('sha256', Buffer.from(signingInput), {
    key: keyPair.privateKey,
    dsaEncoding: 'ieee-p1363',
  });
  return `${signingInput}.${signature.toString('base64url')}`;
}

function buildAuthCookieValue(accessToken) {
  const now = Math.floor(Date.now() / 1000);
  const session = {
    access_token: accessToken,
    refresh_token: 'refresh-token-valid',
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: now + 3600,
    user: {
      id: USER_ID,
      email: 'alex@example.com',
      app_metadata: { provider: 'email' },
      user_metadata: { full_name: 'Alex' },
    },
  };
  return `base64-${Buffer.from(JSON.stringify(session)).toString('base64url')}`;
}

async function startMockSupabaseServer(initialKeyPair) {
  let activeJwks = [initialKeyPair.publicJwk];
  const requests = [];

  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    requests.push({ method: req.method, path: url.pathname });

    if (req.method === 'GET' && url.pathname === '/auth/v1/.well-known/jwks.json') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ keys: activeJwks }));
      return;
    }

    if (req.method === 'GET' && url.pathname === '/auth/v1/user') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          id: USER_ID,
          email: 'alex@example.com',
          app_metadata: { provider: 'email' },
          user_metadata: { full_name: 'Alex' },
        })
      );
      return;
    }

    if (url.pathname.startsWith('/rest/v1/')) {
      if (req.method === 'DELETE') {
        res.writeHead(204);
        res.end();
        return;
      }
      if (url.pathname === '/rest/v1/profiles') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(null));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify([]));
      return;
    }

    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'not_found', path: url.pathname }));
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;

  return {
    baseUrl,
    requests,
    clearRequests() {
      requests.length = 0;
    },
    setActiveJwks(keys) {
      activeJwks = keys;
    },
    async close() {
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

function withMockSupabaseEnv(baseUrl, fn) {
  const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const prevKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  process.env.NEXT_PUBLIC_SUPABASE_URL = baseUrl;
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = ANON_KEY;
  clearCachedJwks();

  return Promise.resolve()
    .then(fn)
    .finally(() => {
      clearCachedJwks();
      currentRequestCookies = [];
      if (prevUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
      else process.env.NEXT_PUBLIC_SUPABASE_URL = prevUrl;
      if (prevKey === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
      else process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = prevKey;
    });
}

test('asymmetric ES256 proxy + SSR loader: cold fetches JWKS once, warm makes zero proxy network calls, and key rotation invalidates cache', async () => {
  const keyPair1 = generateEs256KeyPair('es256-kid-1');
  const mockServer = await startMockSupabaseServer(keyPair1);

  try {
    await withMockSupabaseEnv(mockServer.baseUrl, async () => {
      const token1 = signEs256Jwt({ keyPair: keyPair1 });
      const cookieName = 'sb-127-auth-token';
      const cookieValue = buildAuthCookieValue(token1);
      const cookieHeader = `${cookieName}=${cookieValue}`;

      // 1. Cold request: proxy() fetches /.well-known/jwks.json once and makes 0 /auth/v1/user calls;
      //    loadInitialHabitData() makes the single authoritative GET /auth/v1/user before /rest/v1/*.
      mockServer.clearRequests();
      currentRequestCookies = [{ name: cookieName, value: cookieValue }];

      const coldProxyRes = await proxy(
        new NextRequest('http://127.0.0.1:3000/', { headers: { cookie: cookieHeader } })
      );
      assert.equal(coldProxyRes.status, 200, 'cold authenticated GET / must pass proxy');
      assert.deepEqual(
        mockServer.requests.map((r) => `${r.method} ${r.path}`),
        ['GET /auth/v1/.well-known/jwks.json'],
        'cold proxy must only fetch JWKS once and never call /auth/v1/user'
      );

      const coldData = await loadInitialHabitData();
      assert.equal(coldData.user?.id, USER_ID);

      const coldJwksCalls = mockServer.requests.filter(
        (r) => r.path === '/auth/v1/.well-known/jwks.json'
      );
      const coldUserCalls = mockServer.requests.filter((r) => r.path === '/auth/v1/user');
      const coldRestCalls = mockServer.requests.filter((r) => r.path.startsWith('/rest/v1/'));
      assert.equal(coldJwksCalls.length, 1, 'cold request must fetch JWKS exactly once');
      assert.equal(coldUserCalls.length, 1, 'cold request must call /auth/v1/user exactly once');
      assert.ok(
        coldRestCalls.length >= 4,
        'loadInitialHabitData must run parallel /rest/v1/* queries'
      );

      // Allow fire-and-forget purgeExpiredDayNotes DELETE from cold load to complete before warm assertions.
      await new Promise((resolve) => setTimeout(resolve, 25));

      // 2. Warm request: 0 proxy network calls (0 JWKS, 0 /auth/v1/user), 1 total /auth/v1/user from loader.
      mockServer.clearRequests();
      currentRequestCookies = [{ name: cookieName, value: cookieValue }];

      const warmProxyRes = await proxy(
        new NextRequest('http://127.0.0.1:3000/', { headers: { cookie: cookieHeader } })
      );
      assert.equal(warmProxyRes.status, 200, 'warm authenticated GET / must pass proxy');
      assert.equal(
        mockServer.requests.length,
        0,
        'warm proxy request must execute zero network calls'
      );

      const warmData = await loadInitialHabitData();
      assert.equal(warmData.user?.id, USER_ID);

      const warmJwksCalls = mockServer.requests.filter(
        (r) => r.path === '/auth/v1/.well-known/jwks.json'
      );
      const warmUserCalls = mockServer.requests.filter((r) => r.path === '/auth/v1/user');
      const warmFirstUserIdx = mockServer.requests.findIndex((r) => r.path === '/auth/v1/user');
      const warmFirstRestIdx = mockServer.requests.findIndex((r) => r.path.startsWith('/rest/v1/'));
      assert.equal(warmJwksCalls.length, 0, 'warm request must execute 0 JWKS fetches');
      assert.equal(warmUserCalls.length, 1, 'warm request must execute 1 total /auth/v1/user call');
      assert.ok(
        warmFirstUserIdx >= 0 && warmFirstUserIdx < warmFirstRestIdx,
        '/auth/v1/user must complete before /rest/v1/* queries'
      );

      // 3a. Key rotation (same kid, rotated key material): proxy fails stale cached JWK, invalidates cache, retries & succeeds.
      const rotatedSameKidPair = generateEs256KeyPair('es256-kid-1');
      mockServer.setActiveJwks([rotatedSameKidPair.publicJwk]);
      const rotatedSameKidToken = signEs256Jwt({ keyPair: rotatedSameKidPair });
      const rotatedSameKidCookie = `${cookieName}=${buildAuthCookieValue(rotatedSameKidToken)}`;

      mockServer.clearRequests();
      const rotatedSameKidRes = await proxy(
        new NextRequest('http://127.0.0.1:3000/', { headers: { cookie: rotatedSameKidCookie } })
      );
      assert.equal(
        rotatedSameKidRes.status,
        200,
        'same-kid key rotation must invalidate stale cache and succeed on retry'
      );
      assert.equal(
        mockServer.requests.filter((r) => r.path === '/auth/v1/.well-known/jwks.json').length,
        1,
        'retry without stale options.jwks must fetch fresh JWKS once'
      );
      assert.equal(
        mockServer.requests.filter((r) => r.path === '/auth/v1/user').length,
        0,
        'key rotation retry must still avoid /auth/v1/user'
      );

      // Prime cache with the rotated key and confirm next warm call uses 0 network calls.
      mockServer.clearRequests();
      const rewarmRes1 = await proxy(
        new NextRequest('http://127.0.0.1:3000/', { headers: { cookie: rotatedSameKidCookie } })
      );
      assert.equal(rewarmRes1.status, 200);
      assert.equal(
        mockServer.requests.filter((r) => r.path === '/auth/v1/.well-known/jwks.json').length,
        1
      );

      mockServer.clearRequests();
      const rewarmRes2 = await proxy(
        new NextRequest('http://127.0.0.1:3000/', { headers: { cookie: rotatedSameKidCookie } })
      );
      assert.equal(rewarmRes2.status, 200);
      assert.equal(mockServer.requests.length, 0, 'rewarmed cache must execute 0 network calls');

      // 3b. Key rotation (new kid): fetchJwk fetches fresh JWKS, proxy detects unseen kid and clears stale cache.
      const keyPair2 = generateEs256KeyPair('es256-kid-2');
      mockServer.setActiveJwks([keyPair2.publicJwk]);
      const token2 = signEs256Jwt({ keyPair: keyPair2 });
      const cookie2 = `${cookieName}=${buildAuthCookieValue(token2)}`;

      mockServer.clearRequests();
      const rotatedNewKidRes = await proxy(
        new NextRequest('http://127.0.0.1:3000/', { headers: { cookie: cookie2 } })
      );
      assert.equal(rotatedNewKidRes.status, 200, 'new-kid key rotation must succeed');
      assert.equal(
        mockServer.requests.filter((r) => r.path === '/auth/v1/.well-known/jwks.json').length,
        1
      );
      assert.equal(mockServer.requests.filter((r) => r.path === '/auth/v1/user').length, 0);

      // Next request refreshes process cache with kid-2, and subsequent request is warm (0 fetches).
      mockServer.clearRequests();
      assert.equal(
        (await proxy(new NextRequest('http://127.0.0.1:3000/', { headers: { cookie: cookie2 } })))
          .status,
        200
      );
      assert.equal(
        mockServer.requests.filter((r) => r.path === '/auth/v1/.well-known/jwks.json').length,
        1
      );

      mockServer.clearRequests();
      assert.equal(
        (await proxy(new NextRequest('http://127.0.0.1:3000/', { headers: { cookie: cookie2 } })))
          .status,
        200
      );
      assert.equal(
        mockServer.requests.length,
        0,
        'warm request after new-kid cache refresh must execute 0 network calls'
      );

      // 4. Forged JWT signed by an unknown key is rejected by proxy and redirects to /login.
      const rogueKeyPair = generateEs256KeyPair('es256-kid-2');
      const forgedToken = signEs256Jwt({ keyPair: rogueKeyPair });
      const forgedCookie = `${cookieName}=${buildAuthCookieValue(forgedToken)}`;

      mockServer.clearRequests();
      const forgedRes = await proxy(
        new NextRequest('http://127.0.0.1:3000/', { headers: { cookie: forgedCookie } })
      );
      assert.equal(forgedRes.status, 307, 'forged JWT must redirect to /login');
      assert.equal(new URL(forgedRes.headers.get('location') ?? '').pathname, '/login');
      assert.equal(
        mockServer.requests.filter((r) => r.path === '/auth/v1/user').length,
        0,
        'forged asymmetric JWT must be rejected locally without calling /auth/v1/user'
      );
    });
  } finally {
    await mockServer.close();
  }
});

test('getCachedJwks deduplicates concurrent fetches and refreshes after 10-minute TTL', async () => {
  clearCachedJwks();
  let fetchCount = 0;

  const mockFetch = async () => {
    fetchCount += 1;
    await new Promise((resolve) => setTimeout(resolve, 15));
    return new Response(
      JSON.stringify({ keys: [{ kty: 'EC', kid: `kid-${fetchCount}`, key_ops: ['verify'] }] }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  };

  const t0 = 1_700_000_000_000;
  const [a, b, c] = await Promise.all([
    getCachedJwks('https://dedup-test.supabase.co', { now: t0, fetchImpl: mockFetch }),
    getCachedJwks('https://dedup-test.supabase.co/', { now: t0, fetchImpl: mockFetch }),
    getCachedJwks('https://dedup-test.supabase.co', { now: t0, fetchImpl: mockFetch }),
  ]);

  assert.equal(fetchCount, 1, 'concurrent getCachedJwks calls must deduplicate to 1 fetch');
  assert.deepEqual(a, b);
  assert.deepEqual(b, c);
  assert.equal(a?.keys[0]?.kid, 'kid-1');

  // Within TTL: still cached
  const stillCached = await getCachedJwks('https://dedup-test.supabase.co', {
    now: t0 + JWKS_CACHE_TTL_MS - 1,
    fetchImpl: mockFetch,
  });
  assert.equal(fetchCount, 1);
  assert.equal(stillCached?.keys[0]?.kid, 'kid-1');

  // After TTL: refreshes
  const refreshed = await getCachedJwks('https://dedup-test.supabase.co', {
    now: t0 + JWKS_CACHE_TTL_MS + 1,
    fetchImpl: mockFetch,
  });
  assert.equal(fetchCount, 2);
  assert.equal(refreshed?.keys[0]?.kid, 'kid-2');

  clearCachedJwks();
});
