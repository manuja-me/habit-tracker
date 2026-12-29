import { NextRequest, NextResponse } from 'next/server';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import { parseConfiguredAppOrigin, sanitizeRedirectPath } from '@/lib/auth/validation';

function resolveRedirectOrigin(request: NextRequest): string {
  return parseConfiguredAppOrigin(process.env.NEXT_PUBLIC_APP_URL) ?? request.nextUrl.origin;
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
