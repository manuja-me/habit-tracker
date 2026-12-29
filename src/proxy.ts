import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import { getPublicSupabaseConfig } from '@/lib/supabase/config';
import { clearCachedJwks, getCachedJwks } from '@/lib/supabase/jwks-cache';
import { THEME_INIT_SCRIPT_HASH, computeScriptSha256 } from '@/lib/theme-init';

const STATIC_AUTH_PATHS = new Set(['/login', '/register', '/forgot-password', '/reset-password']);

const PUBLIC_PATHS = new Set([
  ...STATIC_AUTH_PATHS,
  '/auth/callback',
  '/manifest.webmanifest',
  '/icon',
  '/apple-icon',
  '/icon-192.png',
  '/icon-512.png',
  '/apple-icon.png',
  '/offline.html',
  '/sw.js',
]);

const SUPABASE_AUTH_COOKIE_RE = /^sb-.+-auth-token(?:\.\d+)?$/;
const INLINE_SCRIPT_RE = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi;
const staticAuthScriptHashesCache = new Map<string, string[]>();

export function hasSupabaseAuthCookie(request: NextRequest): boolean {
  return request.cookies
    .getAll()
    .some((cookie) => SUPABASE_AUTH_COOKIE_RE.test(cookie.name) && cookie.value.length > 0);
}

function getStaticAuthInlineScriptHashes(pathname: string): string[] {
  const cached = staticAuthScriptHashesCache.get(pathname);
  if (cached) return cached;

  const hashes = new Set<string>([THEME_INIT_SCRIPT_HASH]);
  const routeSegment = pathname.replace(/^\/+/, '');
  if (routeSegment && !routeSegment.includes('/') && !routeSegment.includes('..')) {
    try {
      const htmlPath = join(process.cwd(), '.next', 'server', 'app', `${routeSegment}.html`);
      const html = readFileSync(htmlPath, 'utf8');
      for (const match of html.matchAll(INLINE_SCRIPT_RE)) {
        const content = match[1];
        if (content) {
          hashes.add(computeScriptSha256(content));
        }
      }
    } catch {
      // Prerendered HTML may not exist in test/dev environments; THEME_INIT_SCRIPT_HASH still applies.
    }
  }

  const result = Array.from(hashes);
  staticAuthScriptHashesCache.set(pathname, result);
  return result;
}

function isPublicAssetOrAuthPath(pathname: string): boolean {
  if (PUBLIC_PATHS.has(pathname)) return true;
  return (
    pathname.startsWith('/_next/') ||
    pathname.startsWith('/auth/') ||
    pathname.startsWith('/icon') ||
    pathname.startsWith('/apple-icon')
  );
}

function buildConnectSources(supabaseOrigin: string | null, isDev: boolean): string[] {
  const connectSources = ["'self'"];
  if (supabaseOrigin) {
    connectSources.push(supabaseOrigin);
    if (isDev && supabaseOrigin.startsWith('http://')) {
      connectSources.push(supabaseOrigin.replace('http://', 'ws://'));
    }
  }
  if (isDev) {
    connectSources.push('ws:', 'wss:');
  }
  return connectSources;
}

function buildCsp(nonce: string, supabaseOrigin: string | null): string {
  const isDev = process.env.NODE_ENV === 'development';
  const connectSources = buildConnectSources(supabaseOrigin, isDev);

  return `
    default-src 'self';
    script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ''};
    style-src 'self' 'unsafe-inline';
    img-src 'self' blob: data: https://lh3.googleusercontent.com;
    font-src 'self' data:;
    object-src 'none';
    base-uri 'self';
    form-action 'self';
    frame-ancestors 'none';
    connect-src ${connectSources.join(' ')};
    worker-src 'self';
    ${isDev ? '' : 'upgrade-insecure-requests;'}
  `
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function buildStaticAuthCsp(pathname: string, supabaseOrigin: string | null): string {
  const isDev = process.env.NODE_ENV === 'development';
  const connectSources = buildConnectSources(supabaseOrigin, isDev);
  const scriptHashes = getStaticAuthInlineScriptHashes(pathname).join(' ');

  return `
    default-src 'self';
    script-src 'self' ${scriptHashes}${isDev ? " 'unsafe-eval'" : ''};
    style-src 'self' 'unsafe-inline';
    img-src 'self' blob: data: https://lh3.googleusercontent.com;
    font-src 'self' data:;
    object-src 'none';
    base-uri 'self';
    form-action 'self';
    frame-ancestors 'none';
    connect-src ${connectSources.join(' ')};
    worker-src 'self';
    ${isDev ? '' : 'upgrade-insecure-requests;'}
  `
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function applySecurityHeaders(response: NextResponse, csp: string): NextResponse {
  response.headers.set('Content-Security-Policy', csp);
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  response.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  return response;
}

function isPossibleJwksMismatchError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const message =
    'message' in error && typeof error.message === 'string' ? error.message.toLowerCase() : '';
  return (
    message.includes('signature') ||
    message.includes('jwk') ||
    message.includes('kid') ||
    message.includes('signing key')
  );
}

export async function proxy(request: NextRequest) {
  const supabaseConfig = getPublicSupabaseConfig();
  let supabaseOrigin: string | null = null;
  if (supabaseConfig) {
    try {
      supabaseOrigin = new URL(supabaseConfig.url).origin;
    } catch {
      supabaseOrigin = null;
    }
  }

  const { pathname } = request.nextUrl;
  const isDev = process.env.NODE_ENV === 'development';
  const isStaticAuthRoute = STATIC_AUTH_PATHS.has(pathname) && !isDev;
  const isNavigationMethod = request.method === 'GET' || request.method === 'HEAD';
  const isServerAction = request.headers.has('next-action');

  const requestHeaders = new Headers(request.headers);
  let csp: string;
  if (isStaticAuthRoute) {
    csp = buildStaticAuthCsp(pathname, supabaseOrigin);
    requestHeaders.set('Content-Security-Policy', csp);
  } else {
    const nonce = Buffer.from(crypto.randomUUID()).toString('base64');
    csp = buildCsp(nonce, supabaseOrigin);
    requestHeaders.set('x-nonce', nonce);
    requestHeaders.set('Content-Security-Policy', csp);
  }

  let response = NextResponse.next({
    request: { headers: requestHeaders },
  });

  if (
    pathname === '/' &&
    isNavigationMethod &&
    !isServerAction &&
    request.nextUrl.searchParams.has('code')
  ) {
    const callbackUrl = request.nextUrl.clone();
    callbackUrl.pathname = '/auth/callback';
    return applySecurityHeaders(NextResponse.redirect(callbackUrl), csp);
  }

  if (isPublicAssetOrAuthPath(pathname) && pathname !== '/login' && pathname !== '/register') {
    return applySecurityHeaders(response, csp);
  }

  if ((pathname === '/login' || pathname === '/register') && !hasSupabaseAuthCookie(request)) {
    return applySecurityHeaders(response, csp);
  }

  // Fail closed to /login for / when Supabase config is missing
  if (!supabaseConfig) {
    if (pathname === '/' && isNavigationMethod && !isServerAction) {
      const loginUrl = request.nextUrl.clone();
      loginUrl.pathname = '/login';
      loginUrl.search = '';
      return applySecurityHeaders(NextResponse.redirect(loginUrl), csp);
    }
    return applySecurityHeaders(response, csp);
  }

  if (isNavigationMethod && !isServerAction) {
    let hasUser = false;
    try {
      const supabase = createServerClient(supabaseConfig.url, supabaseConfig.anonKey, {
        cookies: {
          getAll() {
            return request.cookies.getAll();
          },
          setAll(cookiesToSet) {
            for (const { name, value } of cookiesToSet) {
              request.cookies.set(name, value);
            }
            response = NextResponse.next({
              request: { headers: requestHeaders },
            });
            for (const { name, value, options } of cookiesToSet) {
              response.cookies.set(name, value, options);
            }
          },
        },
      });

      const cachedJwks = hasSupabaseAuthCookie(request)
        ? await getCachedJwks(supabaseConfig.url)
        : null;

      let claimsResult: Awaited<ReturnType<typeof supabase.auth.getClaims>>;
      try {
        claimsResult = await supabase.auth.getClaims(
          undefined,
          cachedJwks ? { jwks: cachedJwks } : undefined
        );
      } catch (claimError) {
        if (!cachedJwks) throw claimError;
        clearCachedJwks(supabaseConfig.url);
        claimsResult = await supabase.auth.getClaims();
      }

      if (claimsResult.error && cachedJwks && isPossibleJwksMismatchError(claimsResult.error)) {
        clearCachedJwks(supabaseConfig.url);
        claimsResult = await supabase.auth.getClaims();
      } else if (
        !claimsResult.error &&
        cachedJwks &&
        cachedJwks.keys.length > 0 &&
        !claimsResult.data?.header?.alg?.startsWith('HS')
      ) {
        const verifiedKid = claimsResult.data?.header?.kid;
        if (
          typeof verifiedKid === 'string' &&
          !cachedJwks.keys.some((key) => key.kid === verifiedKid)
        ) {
          clearCachedJwks(supabaseConfig.url);
        }
      }

      hasUser = !claimsResult.error && Boolean(claimsResult.data?.claims?.sub);
    } catch {
      hasUser = false;
    }

    if (!hasUser && pathname === '/') {
      const loginUrl = request.nextUrl.clone();
      loginUrl.pathname = '/login';
      loginUrl.search = '';
      const redirect = NextResponse.redirect(loginUrl);
      for (const cookie of response.cookies.getAll()) {
        redirect.cookies.set(cookie);
      }
      return applySecurityHeaders(redirect, csp);
    }

    if (hasUser && (pathname === '/login' || pathname === '/register')) {
      const homeUrl = request.nextUrl.clone();
      homeUrl.pathname = '/';
      homeUrl.search = '';
      const redirect = NextResponse.redirect(homeUrl);
      for (const cookie of response.cookies.getAll()) {
        redirect.cookies.set(cookie);
      }
      return applySecurityHeaders(redirect, csp);
    }
  }

  return applySecurityHeaders(response, csp);
}

export const config = {
  matcher: [
    {
      source: '/((?!api|_next/static|_next/image|favicon.ico).*)',
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
  ],
};
