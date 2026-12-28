'use server';

import { headers } from 'next/headers';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createServerSupabaseClient } from '../supabase/server';
import {
  hasRecoveryAmr,
  isValidEmail,
  isValidUuid,
  safeAvatarUrl,
  validateDisplayName,
  validatePassword,
} from '../auth/validation';
import { mapAuthUser, type AppUser, type ProfileRow } from './habit-data';

export type { AppUser };

const HOST_HEADER_RE = /^[a-zA-Z0-9.-]+(:\d+)?$/;
const LOOPBACK_HOST_RE = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

// Ensure avatar URLs are always validated via safeAvatarUrl
function withSafeAvatar(user: AppUser): AppUser {
  return { ...user, avatarUrl: safeAvatarUrl(user.avatarUrl) };
}

async function getAppOrigin(): Promise<string | null> {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (configured) {
    try {
      const parsed = new URL(configured);
      const isLocal = parsed.protocol === 'http:' && LOOPBACK_HOST_RE.test(parsed.host);
      if ((isLocal || parsed.protocol === 'https:') && !parsed.username && !parsed.password) {
        return parsed.origin;
      }
    } catch {
      // Fall through to platform origin or loopback header
    }
  }

  const headerList = await headers();
  const rawHost = headerList.get('host')?.trim() || '';
  if (LOOPBACK_HOST_RE.test(rawHost)) {
    return `http://${rawHost}`;
  }

  // Only trust Vercel-managed host env vars in production (never arbitrary x-forwarded-host).
  const vercelHost = (
    process.env.VERCEL_PROJECT_PRODUCTION_URL ||
    process.env.VERCEL_URL ||
    ''
  ).trim();
  if (vercelHost && HOST_HEADER_RE.test(vercelHost)) {
    return `https://${vercelHost}`;
  }

  return null;
}

export async function getCurrentUserAction(): Promise<AppUser | null> {
  try {
    const supabase = await createServerSupabaseClient();
    if (!supabase) return null;

    const {
      data: { user: authUser },
      error,
    } = await supabase.auth.getUser();
    if (error || !authUser || !isValidUuid(authUser.id)) {
      return null;
    }

    let profile: { display_name?: string | null; avatar_url?: string | null } | null = null;
    const { data: profileRow, error: profileError } = await supabase
      .from('profiles')
      .select('display_name, avatar_url')
      .eq('id', authUser.id)
      .maybeSingle();

    if (!profileError && profileRow) {
      profile = profileRow;
    }

    return withSafeAvatar(mapAuthUser(authUser, profile));
  } catch {
    return null;
  }
}

export async function requireAuth(options?: { includeProfile?: boolean }): Promise<{
  supabase: SupabaseClient;
  user: AppUser;
  profile: ProfileRow | null;
}> {
  const supabase = await createServerSupabaseClient();
  if (!supabase) {
    throw new Error('Unauthorized: Valid session required.');
  }

  const {
    data: { user: authUser },
    error,
  } = await supabase.auth.getUser();
  if (error || !authUser || !isValidUuid(authUser.id)) {
    throw new Error('Unauthorized: Valid session required.');
  }

  let profileRow: ProfileRow | null = null;
  if (options?.includeProfile) {
    const { data } = await supabase
      .from('profiles')
      .select('display_name, avatar_url, last_seen_at, updated_at')
      .eq('id', authUser.id)
      .maybeSingle();
    profileRow = (data as ProfileRow | null) ?? null;
  }

  const profile = profileRow;

  return {
    supabase,
    user: withSafeAvatar(mapAuthUser(authUser, profile)),
    profile,
  };
}

export async function signInWithPasswordAction(
  email: string,
  password: string
): Promise<{ success: boolean; error?: string; user?: AppUser }> {
  try {
    const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    if (
      !isValidEmail(cleanEmail) ||
      typeof password !== 'string' ||
      password.length === 0 ||
      password.length > 128
    ) {
      return { success: false, error: 'Invalid email or password.' };
    }

    const supabase = await createServerSupabaseClient();
    if (!supabase) {
      return { success: false, error: 'Authentication service is not configured.' };
    }

    const { data, error } = await supabase.auth.signInWithPassword({
      email: cleanEmail,
      password,
    });

    if (error || !data.user) {
      return { success: false, error: 'Invalid email or password.' };
    }

    const { data: profileRow } = await supabase
      .from('profiles')
      .select('display_name, avatar_url')
      .eq('id', data.user.id)
      .maybeSingle();

    return {
      success: true,
      user: mapAuthUser(data.user, profileRow),
    };
  } catch {
    return { success: false, error: 'Invalid email or password.' };
  }
}

export async function signUpWithPasswordAction(
  email: string,
  password: string,
  displayName: string
): Promise<{
  success: boolean;
  error?: string;
  needsEmailConfirmation?: boolean;
  user?: AppUser;
}> {
  try {
    const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    if (!isValidEmail(cleanEmail)) {
      return { success: false, error: 'Please enter a valid email address.' };
    }

    const passwordCheck = validatePassword(password);
    if (!passwordCheck.valid) {
      return { success: false, error: passwordCheck.error };
    }

    const nameCheck = validateDisplayName(displayName);
    if (!nameCheck.valid) {
      return { success: false, error: nameCheck.error };
    }

    const supabase = await createServerSupabaseClient();
    if (!supabase) {
      return { success: false, error: 'Authentication service is not configured.' };
    }

    const cleanName = displayName.trim();
    const origin = await getAppOrigin();
    const { data, error } = await supabase.auth.signUp({
      email: cleanEmail,
      password,
      options: {
        data: { display_name: cleanName },
        ...(origin ? { emailRedirectTo: `${origin}/auth/callback` } : {}),
      },
    });

    if (error) {
      console.error('signUpWithPasswordAction error:', error.message);
      return { success: false, error: 'Could not create account. Please try again.' };
    }

    // Supabase returns empty identities when email already exists with confirmations enabled.
    if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
      return { success: true, needsEmailConfirmation: true };
    }

    if (!data.session || !data.user) {
      return { success: true, needsEmailConfirmation: true };
    }

    return {
      success: true,
      needsEmailConfirmation: false,
      user: mapAuthUser(data.user, { display_name: cleanName }),
    };
  } catch (err) {
    console.error('signUpWithPasswordAction exception:', err);
    return { success: false, error: 'Could not create account. Please try again.' };
  }
}

export async function requestPasswordResetAction(
  email: string
): Promise<{ success: boolean; error?: string }> {
  const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
  if (!isValidEmail(cleanEmail)) {
    return { success: false, error: 'Please enter a valid email address.' };
  }

  try {
    const supabase = await createServerSupabaseClient();
    if (!supabase) {
      return { success: false, error: 'Authentication service is not configured.' };
    }

    const origin = await getAppOrigin();
    const { error } = await supabase.auth.resetPasswordForEmail(cleanEmail, {
      ...(origin ? { redirectTo: `${origin}/auth/callback?next=/reset-password` } : {}),
    });

    if (error) {
      console.error('requestPasswordResetAction error:', error.message);
    }

    // Always return generic success for valid email syntax to prevent enumeration (CWE-204).
    return { success: true };
  } catch (err) {
    console.error('requestPasswordResetAction exception:', err);
    return { success: true };
  }
}

async function revokeOtherSessions(supabase: SupabaseClient, context: string): Promise<void> {
  try {
    const { error } = await supabase.auth.signOut({ scope: 'others' });
    if (error) {
      console.error(`${context} signOut others error:`, error.message);
    }
  } catch (err) {
    console.error(`${context} signOut others exception:`, err);
  }
}

export async function changePasswordAction(
  currentPassword: string,
  newPassword: string
): Promise<{ success: boolean; error?: string }> {
  try {
    if (typeof currentPassword !== 'string' || currentPassword.length === 0) {
      return { success: false, error: 'Current password is required.' };
    }
    if (currentPassword.length > 128) {
      return { success: false, error: 'Current password is incorrect.' };
    }

    const passwordCheck = validatePassword(newPassword);
    if (!passwordCheck.valid) {
      return { success: false, error: passwordCheck.error };
    }

    const { supabase, user } = await requireAuth();
    const cleanEmail = user.email.trim().toLowerCase();
    if (!isValidEmail(cleanEmail)) {
      return { success: false, error: 'Current password is incorrect.' };
    }

    const { error: verifyError } = await supabase.auth.signInWithPassword({
      email: cleanEmail,
      password: currentPassword,
    });
    if (verifyError) {
      return { success: false, error: 'Current password is incorrect.' };
    }

    const { error } = await supabase.auth.updateUser({ password: newPassword });
    if (error) {
      console.error('changePasswordAction error:', error.message);
      return { success: false, error: 'Could not update password. Please try again.' };
    }

    await revokeOtherSessions(supabase, 'changePasswordAction');
    return { success: true };
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('Unauthorized:')) {
      return { success: false, error: 'Your session has expired. Please sign in again.' };
    }
    return { success: false, error: 'Could not update password. Please try again.' };
  }
}

export async function updatePasswordAction(
  newPassword: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const passwordCheck = validatePassword(newPassword);
    if (!passwordCheck.valid) {
      return { success: false, error: passwordCheck.error };
    }

    const { supabase } = await requireAuth();
    const { data: claimsData, error: claimsError } = await supabase.auth.getClaims();
    if (claimsError || !claimsData?.claims || !hasRecoveryAmr(claimsData.claims.amr)) {
      return {
        success: false,
        error: 'A password recovery link is required to reset your password. Request a new link.',
      };
    }

    const { error } = await supabase.auth.updateUser({ password: newPassword });
    if (error) {
      console.error('updatePasswordAction error:', error.message);
      return { success: false, error: 'Could not update password. Please try again.' };
    }

    await revokeOtherSessions(supabase, 'updatePasswordAction');
    return { success: true };
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('Unauthorized:')) {
      return { success: false, error: 'Your reset session has expired. Request a new link.' };
    }
    return { success: false, error: 'Could not update password. Please try again.' };
  }
}

export async function updateProfileAction(
  displayName: string
): Promise<{ success: boolean; error?: string; user?: AppUser }> {
  try {
    const nameCheck = validateDisplayName(displayName);
    if (!nameCheck.valid) {
      return { success: false, error: nameCheck.error };
    }

    const { supabase, user } = await requireAuth({ includeProfile: true });
    const cleanName = displayName.trim();

    const { error: profileError } = await supabase
      .from('profiles')
      .upsert(
        { id: user.id, display_name: cleanName, updated_at: new Date().toISOString() },
        { onConflict: 'id' }
      );
    if (profileError) {
      console.error('updateProfileAction profileError:', profileError.message);
      return { success: false, error: 'Could not update profile. Please try again.' };
    }

    const { error: authError } = await supabase.auth.updateUser({
      data: { display_name: cleanName },
    });
    if (authError) {
      console.error('updateProfileAction authError:', authError.message);
    }

    return {
      success: true,
      user: { ...user, displayName: cleanName },
    };
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('Unauthorized:')) {
      return { success: false, error: err.message };
    }
    return { success: false, error: 'Could not update profile. Please try again.' };
  }
}

export async function signOutAction(): Promise<{ success: boolean }> {
  try {
    const supabase = await createServerSupabaseClient();
    if (!supabase) return { success: true };
    const { error } = await supabase.auth.signOut();
    if (error) {
      console.error('signOutAction error:', error.message);
      return { success: false };
    }
    return { success: true };
  } catch {
    return { success: false };
  }
}
