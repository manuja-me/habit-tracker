import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import { getPublicSupabaseConfig } from '@/lib/supabase/config';

const PUBLIC_PATHS = new Set([
  '/login',
  '/register',
  '/forgot-password',
  '/reset-password',
  '/auth/callback',
  '/manifest.webmanifest',
  '/icon',
  '/apple-icon',
  '/icon-192.png',
  '/icon-512.png',
  '/apple-icon.png',
  '/sw.js',
]);

function isPublicAssetOrAuthPath(pathname: string): boolean {
  if (PUBLIC_PATHS.has(pathname)) return true;
  return (
    pathname.startsWith('/_next/') ||
    pathname.startsWith('/auth/') ||
    pathname.startsWith('/icon') ||
    pathname.startsWith('/apple-icon')
  );
}

function buildCsp(nonce: string, supabaseOrigin: string | null): string {
  const isDev = process.env.NODE_ENV === 'development';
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

function applySecurityHeaders(response: NextResponse, csp: string): NextResponse {
  response.headers.set('Content-Security-Policy', csp);
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  response.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  return response;
}

export async function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString('base64');
  const supabaseConfig = getPublicSupabaseConfig();
  let supabaseOrigin: string | null = null;
  if (supabaseConfig) {
    try {
      supabaseOrigin = new URL(supabaseConfig.url).origin;
    } catch {
      supabaseOrigin = null;
    }
  }

  const csp = buildCsp(nonce, supabaseOrigin);
  const { pathname } = request.nextUrl;
  const isNavigationMethod = request.method === 'GET' || request.method === 'HEAD';
  const isServerAction = request.headers.has('next-action');

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('Content-Security-Policy', csp);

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

  if (isServerAction) {
    return applySecurityHeaders(response, csp);
  }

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

    const { data, error } = await supabase.auth.getUser();
    hasUser = !error && Boolean(data.user);
  } catch {
    hasUser = false;
  }

  if (isNavigationMethod && !isServerAction) {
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
