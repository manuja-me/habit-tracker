import { NextRequest, NextResponse } from 'next/server';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import { sanitizeRedirectPath } from '@/lib/auth/validation';

const HOST_HEADER_RE = /^[a-zA-Z0-9.-]+(:\d+)?$/;
const LOOPBACK_HOST_RE = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

function resolveRedirectOrigin(request: NextRequest): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (configured) {
    try {
      const parsed = new URL(configured);
      const isLocal = parsed.protocol === 'http:' && LOOPBACK_HOST_RE.test(parsed.host);
      if ((isLocal || parsed.protocol === 'https:') && !parsed.username && !parsed.password) {
        return parsed.origin;
      }
    } catch {
      // Fall back to request origin below
    }
  }

  const forwardedHost = request.headers.get('x-forwarded-host')?.split(',', 1)[0]?.trim();
  if (
    forwardedHost &&
    !LOOPBACK_HOST_RE.test(request.nextUrl.host) &&
    HOST_HEADER_RE.test(forwardedHost)
  ) {
    return `https://${forwardedHost}`;
  }

  return request.nextUrl.origin;
}

export async function GET(request: NextRequest) {
  const origin = resolveRedirectOrigin(request);
  const { searchParams } = request.nextUrl;
  const code = searchParams.get('code');
  const next = sanitizeRedirectPath(searchParams.get('next'));

  if (!code) {
    return NextResponse.redirect(`${origin}/login?error=auth_callback_failed`);
  }

  try {
    const supabase = await createServerSupabaseClient();
    if (!supabase) {
      return NextResponse.redirect(`${origin}/login?error=auth_callback_failed`);
    }

    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) {
      console.error('Auth callback exchange error:', error.message);
      return NextResponse.redirect(`${origin}/login?error=auth_callback_failed`);
    }

    return NextResponse.redirect(`${origin}${next}`);
  } catch (err) {
    console.error('Auth callback exception:', err);
    return NextResponse.redirect(`${origin}/login?error=auth_callback_failed`);
  }
}
