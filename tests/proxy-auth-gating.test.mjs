import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

let getClaimsCallCount = 0;
let getUserCallCount = 0;
let getClaimsCalls = [];
let mockClaimsHandler = async () => ({ data: null, error: null });
let mockCookiesToSet = [];

globalThis.__proxyTestCreateServerClient = (_url, _key, clientOptions) => ({
  auth: {
    async getClaims(jwt, options) {
      getClaimsCallCount += 1;
      getClaimsCalls.push({ jwt, options });
      if (mockCookiesToSet.length > 0) {
        clientOptions?.cookies?.setAll?.(mockCookiesToSet);
      }
      return mockClaimsHandler(jwt, options);
    },
    async getUser() {
      getUserCallCount += 1;
      throw new Error('proxy must not call supabase.auth.getUser() directly');
    },
  },
});

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'next/server') {
      return nextResolve('next/server.js', context);
    }
    if (specifier === '@supabase/ssr') {
      return {
        url: 'data:text/javascript,export const createServerClient = (...args) => globalThis.__proxyTestCreateServerClient(...args);',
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
const { proxy, hasSupabaseAuthCookie } = await import('../src/proxy.ts');
const { clearCachedJwks } = await import('../src/lib/supabase/jwks-cache.ts');
const { THEME_INIT_SCRIPT_HASH } = await import('../src/lib/theme-init.ts');

const MOCK_JWKS = {
  keys: [{ kty: 'EC', crv: 'P-256', kid: 'kid-1', alg: 'ES256', key_ops: ['verify'] }],
};

function withSupabaseEnv(fn) {
  const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const prevKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const prevNodeEnv = process.env.NODE_ENV;
  const prevFetch = globalThis.fetch;
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example-project.supabase.co';
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-key-test';
  process.env.NODE_ENV = 'production';
  clearCachedJwks();
  globalThis.fetch = async (input) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.endsWith('/auth/v1/.well-known/jwks.json')) {
      return new Response(JSON.stringify(MOCK_JWKS), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    throw new Error(`Unexpected fetch in proxy-auth-gating test: ${url}`);
  };
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      clearCachedJwks();
      globalThis.fetch = prevFetch;
      if (prevUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
      else process.env.NEXT_PUBLIC_SUPABASE_URL = prevUrl;
      if (prevKey === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
      else process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = prevKey;
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
    });
}

test('hasSupabaseAuthCookie detects single and chunked sb-*-auth-token cookies only', () => {
  const noCookies = new NextRequest('https://zenith.example/login');
  assert.equal(hasSupabaseAuthCookie(noCookies), false);

  const unrelated = new NextRequest('https://zenith.example/login', {
    headers: { cookie: 'theme=dark; sb-proj-auth-token-code-verifier=abc123' },
  });
  assert.equal(hasSupabaseAuthCookie(unrelated), false);

  const singleToken = new NextRequest('https://zenith.example/login', {
    headers: { cookie: 'sb-abc123-auth-token=base64-session' },
  });
  assert.equal(hasSupabaseAuthCookie(singleToken), true);

  const chunkedToken = new NextRequest('https://zenith.example/login', {
    headers: { cookie: 'sb-abc123-auth-token.0=part0; sb-abc123-auth-token.1=part1' },
  });
  assert.equal(hasSupabaseAuthCookie(chunkedToken), true);
});

test('GET /login and /register without Supabase auth cookie return 200 without invoking supabase.auth.getClaims()', async () => {
  await withSupabaseEnv(async () => {
    for (const path of ['/login', '/register']) {
      getClaimsCallCount = 0;
      getUserCallCount = 0;
      getClaimsCalls = [];
      mockClaimsHandler = async () => ({
        data: { claims: { sub: 'user-1' }, header: { alg: 'ES256', kid: 'kid-1' } },
        error: null,
      });

      const req = new NextRequest(`https://zenith.example${path}`);
      const res = await proxy(req);

      assert.equal(res.status, 200, `${path} without cookies must return HTTP 200`);
      assert.equal(
        getClaimsCallCount,
        0,
        `${path} without cookies must not invoke supabase.auth.getClaims()`
      );
      assert.equal(getUserCallCount, 0);

      const csp = res.headers.get('Content-Security-Policy') ?? '';
      assert.ok(csp.includes(THEME_INIT_SCRIPT_HASH), `${path} CSP must include theme script hash`);
      assert.equal(
        csp.includes("'nonce-"),
        false,
        `${path} static CSP must omit per-request nonce`
      );
      const scriptSrc = csp.match(/script-src[^;]+/)?.[0] ?? '';
      assert.equal(
        scriptSrc.includes("'unsafe-inline'"),
        false,
        `${path} script-src must not allow unsafe-inline`
      );
      assert.equal(
        scriptSrc.includes("'unsafe-eval'"),
        false,
        `${path} script-src must not allow unsafe-eval`
      );
    }
  });
});

test('GET /login with valid Supabase auth cookie invokes supabase.auth.getClaims() with cached JWKS and redirects to /', async () => {
  await withSupabaseEnv(async () => {
    getClaimsCallCount = 0;
    getUserCallCount = 0;
    getClaimsCalls = [];
    mockClaimsHandler = async () => ({
      data: { claims: { sub: 'user-123' }, header: { alg: 'ES256', kid: 'kid-1' } },
      error: null,
    });

    const req = new NextRequest('https://zenith.example/login', {
      headers: { cookie: 'sb-example-auth-token=valid-token' },
    });
    const res = await proxy(req);

    assert.equal(
      getClaimsCallCount,
      1,
      '/login with auth cookie must validate session via getClaims()'
    );
    assert.equal(getUserCallCount, 0);
    assert.deepEqual(getClaimsCalls[0]?.options, { jwks: MOCK_JWKS });
    assert.equal(res.status, 307);
    assert.equal(new URL(res.headers.get('location') ?? '').pathname, '/');
  });
});

test('GET /login with expired Supabase auth cookie invokes getClaims() and stays on /login', async () => {
  await withSupabaseEnv(async () => {
    getClaimsCallCount = 0;
    getUserCallCount = 0;
    getClaimsCalls = [];
    mockClaimsHandler = async () => ({
      data: null,
      error: { message: 'JWT has expired' },
    });

    const req = new NextRequest('https://zenith.example/login', {
      headers: { cookie: 'sb-example-auth-token.0=expired-token' },
    });
    const res = await proxy(req);

    assert.equal(getClaimsCallCount, 1);
    assert.equal(getUserCallCount, 0);
    assert.equal(res.status, 200);
  });
});

test('GET / without cookies still validates session via getClaims(), redirects to /login, and enforces nonce CSP', async () => {
  await withSupabaseEnv(async () => {
    getClaimsCallCount = 0;
    getUserCallCount = 0;
    getClaimsCalls = [];
    mockClaimsHandler = async () => ({ data: null, error: null });

    const req = new NextRequest('https://zenith.example/');
    const res = await proxy(req);

    assert.equal(getClaimsCallCount, 1, '/ must always validate session via getClaims()');
    assert.equal(getUserCallCount, 0);
    assert.equal(getClaimsCalls[0]?.options, undefined);
    assert.equal(res.status, 307);
    assert.equal(new URL(res.headers.get('location') ?? '').pathname, '/login');

    const csp = res.headers.get('Content-Security-Policy') ?? '';
    assert.match(csp, /script-src 'self' 'nonce-[^']+' 'strict-dynamic';/);
  });
});

test('GET /?code=pkce forwards to /auth/callback without calling getClaims()', async () => {
  await withSupabaseEnv(async () => {
    getClaimsCallCount = 0;
    getUserCallCount = 0;
    const req = new NextRequest('https://zenith.example/?code=pkce-123');
    const res = await proxy(req);

    assert.equal(getClaimsCallCount, 0);
    assert.equal(getUserCallCount, 0);
    assert.equal(res.status, 307);
    const location = new URL(res.headers.get('location') ?? '');
    assert.equal(location.pathname, '/auth/callback');
    assert.equal(location.searchParams.get('code'), 'pkce-123');
  });
});

test('GET /offline.html is allowed without authentication or getClaims()/getUser() so SW precaching succeeds', async () => {
  await withSupabaseEnv(async () => {
    getClaimsCallCount = 0;
    getUserCallCount = 0;
    const req = new NextRequest('https://zenith.example/offline.html');
    const res = await proxy(req);

    assert.equal(getClaimsCallCount, 0, '/offline.html must not invoke supabase.auth.getClaims()');
    assert.equal(getUserCallCount, 0, '/offline.html must not invoke supabase.auth.getUser()');
    assert.equal(res.status, 200, '/offline.html must return HTTP 200');
    assert.ok(res.headers.get('Content-Security-Policy'), '/offline.html must include CSP header');
    assert.equal(res.headers.get('X-Content-Type-Options'), 'nosniff');
  });
});

function assertAllSecurityHeaders(res, label) {
  assert.ok(
    res.headers.get('Content-Security-Policy'),
    `${label} must set Content-Security-Policy`
  );
  assert.equal(
    res.headers.get('X-Content-Type-Options'),
    'nosniff',
    `${label} must set X-Content-Type-Options`
  );
  assert.equal(
    res.headers.get('Referrer-Policy'),
    'strict-origin-when-cross-origin',
    `${label} must set Referrer-Policy`
  );
  assert.equal(
    res.headers.get('Permissions-Policy'),
    'camera=(), microphone=(), geolocation=()',
    `${label} must set Permissions-Policy`
  );
}

test('post-auth redirects copy refreshed Supabase cookies, clear query params, and attach all four security headers', async () => {
  await withSupabaseEnv(async () => {
    try {
      // Unauthenticated GET / redirects to /login with refreshed cookies
      getClaimsCallCount = 0;
      getUserCallCount = 0;
      getClaimsCalls = [];
      mockClaimsHandler = async () => ({ data: null, error: null });
      mockCookiesToSet = [
        { name: 'sb-example-auth-token', value: 'cleared-or-refreshed', options: { path: '/' } },
      ];

      const unauthReq = new NextRequest('https://zenith.example/?tab=stats');
      const unauthRes = await proxy(unauthReq);

      assert.equal(unauthRes.status, 307);
      const loginLocation = new URL(unauthRes.headers.get('location') ?? '');
      assert.equal(loginLocation.pathname, '/login');
      assert.equal(loginLocation.search, '');
      assert.equal(unauthRes.cookies.get('sb-example-auth-token')?.value, 'cleared-or-refreshed');
      assertAllSecurityHeaders(unauthRes, 'unauthenticated redirect to /login');

      // Authenticated GET /login redirects to / with refreshed cookies
      getClaimsCallCount = 0;
      getUserCallCount = 0;
      getClaimsCalls = [];
      mockClaimsHandler = async () => ({
        data: { claims: { sub: 'user-123' }, header: { alg: 'ES256', kid: 'kid-1' } },
        error: null,
      });
      mockCookiesToSet = [
        { name: 'sb-example-auth-token', value: 'rotated-session-token', options: { path: '/' } },
      ];

      const authReq = new NextRequest('https://zenith.example/login?next=%2F', {
        headers: { cookie: 'sb-example-auth-token=previous-token' },
      });
      const authRes = await proxy(authReq);

      assert.equal(authRes.status, 307);
      const homeLocation = new URL(authRes.headers.get('location') ?? '');
      assert.equal(homeLocation.pathname, '/');
      assert.equal(homeLocation.search, '');
      assert.equal(authRes.cookies.get('sb-example-auth-token')?.value, 'rotated-session-token');
      assertAllSecurityHeaders(authRes, 'authenticated redirect to /');
    } finally {
      mockCookiesToSet = [];
    }
  });
});

test('dynamic and static auth routes emit identical non-script CSP directives', async () => {
  await withSupabaseEnv(async () => {
    mockClaimsHandler = async () => ({ data: null, error: null });
    mockCookiesToSet = [];

    const dynamicRes = await proxy(new NextRequest('https://zenith.example/'));
    const staticRes = await proxy(new NextRequest('https://zenith.example/login'));

    const parseNonScriptDirectives = (csp) =>
      csp
        .split(';')
        .map((directive) => directive.trim())
        .filter((directive) => directive.length > 0 && !directive.startsWith('script-src '));

    const dynamicCsp = dynamicRes.headers.get('Content-Security-Policy') ?? '';
    const staticCsp = staticRes.headers.get('Content-Security-Policy') ?? '';

    assert.match(dynamicCsp, /script-src 'self' 'nonce-[^']+' 'strict-dynamic';/);
    assert.ok(staticCsp.includes(`script-src 'self' ${THEME_INIT_SCRIPT_HASH}`));
    assert.deepEqual(
      parseNonScriptDirectives(dynamicCsp),
      parseNonScriptDirectives(staticCsp),
      'dynamic and static auth routes must share identical non-script CSP directives'
    );
  });
});

test('POST / with next-action header bypasses getClaims()', async () => {
  await withSupabaseEnv(async () => {
    getClaimsCallCount = 0;
    getUserCallCount = 0;
    const req = new NextRequest('https://zenith.example/', {
      method: 'POST',
      headers: {
        'next-action': 'action-id-123',
        cookie: 'sb-example-auth-token=valid-token',
      },
    });
    const res = await proxy(req);

    assert.equal(getClaimsCallCount, 0);
    assert.equal(getUserCallCount, 0);
    assert.equal(res.status, 200);
  });
});

test('GET / retries getClaims() without stale options.jwks on signature mismatch', async () => {
  await withSupabaseEnv(async () => {
    getClaimsCallCount = 0;
    getUserCallCount = 0;
    getClaimsCalls = [];
    mockClaimsHandler = async (_jwt, options) => {
      if (options?.jwks) {
        return { data: null, error: { message: 'Invalid JWT signature' } };
      }
      return {
        data: { claims: { sub: 'user-rotated' }, header: { alg: 'ES256', kid: 'kid-2' } },
        error: null,
      };
    };

    const req = new NextRequest('https://zenith.example/', {
      headers: { cookie: 'sb-example-auth-token=rotated-token' },
    });
    const res = await proxy(req);

    assert.equal(getClaimsCallCount, 2);
    assert.equal(getUserCallCount, 0);
    assert.deepEqual(getClaimsCalls[0]?.options, { jwks: MOCK_JWKS });
    assert.equal(getClaimsCalls[1]?.options, undefined);
    assert.equal(res.status, 200);
  });
});
