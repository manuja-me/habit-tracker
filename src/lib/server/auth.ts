'use server';

import { cookies, headers } from 'next/headers';
import crypto from 'crypto';
import { getCleanSupabaseConfig, getServerSupabase } from './supabase';
import { purgeUserData } from './user-management';
import {
  OWNER_USER_ID,
  COOKIE_NAME,
  SECRET_HMAC_KEY,
  deriveVaultKey,
  isBlockedOwnerPin,
  type SessionUser,
  checkRateLimit,
  recordFailedAttempt,
  resetFailedAttempts,
  hashPinScrypt,
  isScryptHash,
  verifyPinHash,
  verifyMasterPin,
  isValidPinFormat,
  createSessionToken,
  getSessionUserFromToken,
  getClientIp,
  isOwnerUser,
  isValidUuid,
} from './auth-utils';

const COOKIE_OPTS = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  path: '/',
};

const LOGIN_ERROR = 'Invalid account name or PIN.';
const RETRY_ERROR = 'Authentication is temporarily unavailable. Please try again.';
const ACCOUNT_CHANGED = 'The signed-in account changed. Lock and unlock Zenith to continue.';
const OWNER_SEED_HASH = 'd4b1fb9e198b108cb929315ebfc003d15db47be352d126639c09d57a942ce293';
const AUTH_FIELDS = 'id, username, role, pin_hash, deactivated_at, session_version';

let localSessionVersion = crypto.randomUUID();

function allowsLocalAuth() {
  return process.env.NODE_ENV !== 'production' && !getCleanSupabaseConfig();
}

const INTENTIONAL_AUTH_ERRORS = new Set([
  ACCOUNT_CHANGED,
  'Unauthorized: Valid session required.',
  'ACCOUNT DEACTIVATED // Reactivation required to access application.',
]);

function getSafeAuthError(err: unknown, context: string, defaultMessage: string): string {
  const rawMessage = err instanceof Error
    ? err.message
    : (err && typeof err === 'object' && 'message' in err ? String((err as { message: unknown }).message) : String(err));
  if (err instanceof Error && INTENTIONAL_AUTH_ERRORS.has(err.message)) {
    return err.message;
  }
  console.error(`${context}:`, rawMessage);
  return defaultMessage;
}

async function reserveAttempt(accountName?: string) {
  const ip = getClientIp(await headers());
  const supabase = getServerSupabase();
  if (!supabase) {
    if (!allowsLocalAuth()) throw new Error(RETRY_ERROR);
    const key = `local-pin:${ip}`;
    const check = checkRateLimit(key);
    if (!check.allowed) return { waitSeconds: check.waitSeconds ?? 1 };
    recordFailedAttempt(key);
    return { waitSeconds: 0, localKey: key };
  }

  const { data, error } = await supabase.rpc('reserve_pin_attempt', {
    client_key: ip,
    account_key: accountName
      ? crypto.createHmac('sha256', SECRET_HMAC_KEY).update(`rate-limit:${accountName.toLowerCase()}`).digest('hex')
      : null,
  });
  if (error || typeof data !== 'number' || !Number.isInteger(data) || data < 0) {
    throw error || new Error(RETRY_ERROR);
  }
  return { waitSeconds: data };
}

function lockoutError(waitSeconds: number) {
  return { success: false as const, waitSeconds, error: `Try again in ${waitSeconds}s.` };
}

async function matchesAccountPin(pin: string, account: { id: string; pin_hash: string }) {
  if (account.id === OWNER_USER_ID) {
    if (process.env.NODE_ENV === 'production' && isBlockedOwnerPin(pin.trim())) return false;
    if (account.pin_hash === OWNER_SEED_HASH || account.pin_hash === 'unconfigured') return verifyMasterPin(pin);
  }
  if (!isScryptHash(account.pin_hash)) await verifyMasterPin(pin);
  return verifyPinHash(pin, account.pin_hash);
}

function assertExpectedAccount(user: SessionUser, expectedUserId: string) {
  if (user.userId !== expectedUserId) throw new Error(ACCOUNT_CHANGED);
}

export type { SessionUser } from './auth-utils';

export async function verifyPinAction(enteredPin: string, username: string, expectedUserId?: string): Promise<{
  success: boolean;
  error?: string;
  waitSeconds?: number;
  user?: SessionUser;
  isLegacyPin?: boolean;
  requiresReactivation?: boolean;
  deactivatedAt?: string;
  remainingMs?: number;
}> {
  try {
    const name = typeof username === 'string' ? username.trim() : '';
    if (!name || name.length > 80 || !isValidPinFormat(enteredPin, true)) {
      return { success: false, error: LOGIN_ERROR };
    }

    const attempt = await reserveAttempt(name);
    if (attempt.waitSeconds) return lockoutError(attempt.waitSeconds);

    const cleanPin = enteredPin.trim();
    const supabase = getServerSupabase();
    let user: SessionUser;
    let deactivatedAt: string | null = null;

    if (!supabase) {
      if (!allowsLocalAuth()) throw new Error(RETRY_ERROR);
      if (expectedUserId !== undefined && expectedUserId !== OWNER_USER_ID) return { success: false, error: LOGIN_ERROR };
      const version = localSessionVersion;
      if (name !== 'owner' || !(await verifyMasterPin(cleanPin))) {
        return { success: false, error: LOGIN_ERROR };
      }
      user = { userId: OWNER_USER_ID, username: 'owner', role: 'owner', sessionVersion: version };
    } else {
      const { data: row, error } = await supabase.from('app_users')
        .select(AUTH_FIELDS).eq('username', name).maybeSingle();
      if (error) throw error;
      if (!row) {
        // Keep nonexistent accounts on the same expensive verification path.
        await verifyMasterPin(cleanPin);
        return { success: false, error: LOGIN_ERROR };
      }
      if ((expectedUserId !== undefined && expectedUserId !== row.id) ||
          !isValidUuid(row.session_version) || !(await matchesAccountPin(cleanPin, row))) {
        return { success: false, error: LOGIN_ERROR };
      }

      deactivatedAt = row.deactivated_at;
      user = {
        userId: row.id,
        username: row.username,
        role: row.role === 'owner' ? 'owner' : 'member',
        isDeactivated: Boolean(deactivatedAt),
        // Use the version of the row whose credential was verified.
        sessionVersion: row.session_version,
      };

      if (!deactivatedAt) {
        const updates: Record<string, string> = { last_login_at: new Date().toISOString() };
        if (cleanPin.length === 6 && !isScryptHash(row.pin_hash) &&
          row.pin_hash !== OWNER_SEED_HASH && row.pin_hash !== 'unconfigured') {
          updates.pin_hash = await hashPinScrypt(cleanPin);
        }
        const { data: current, error: updateError } = await supabase.from('app_users').update(updates)
          .eq('id', row.id).eq('session_version', row.session_version)
          .eq('pin_hash', row.pin_hash).select('id').maybeSingle();
        if (updateError) throw updateError;
        if (!current) return { success: false, error: LOGIN_ERROR };
      }
    }

    const cookieStore = await cookies();
    if (deactivatedAt) {
      const gracePeriod = 7 * 24 * 60 * 60 * 1000;
      const now = Date.now();
      const remainingMs = gracePeriod - (now - new Date(deactivatedAt).getTime());
      if (remainingMs <= 0) {
        const purged = supabase &&
          await purgeUserData(supabase, user.userId, new Date(now - gracePeriod).toISOString());
        return {
          success: false,
          error: purged ? 'This account was permanently deleted after the 7-day grace period.' : LOGIN_ERROR,
        };
      }
      cookieStore.set(COOKIE_NAME, createSessionToken(user), COOKIE_OPTS);
      return { success: true, user, requiresReactivation: true, deactivatedAt, remainingMs };
    }

    if (attempt.localKey) resetFailedAttempts(attempt.localKey);
    cookieStore.set(COOKIE_NAME, createSessionToken(user), COOKIE_OPTS);
    return { success: true, user, isLegacyPin: cleanPin.length === 4 && Boolean(supabase) };
  } catch (error) {
    return { success: false, error: getSafeAuthError(error, 'verifyPinAction error', RETRY_ERROR) };
  }
}

/**
 * Server Action: Check if client has a valid session cookie and return user metadata
 */
export async function checkSessionUserAction(): Promise<{
  authenticated: boolean;
  user: SessionUser | null;
}> {
  const user = await getCurrentUserAction();
  if (user && !user.isDeactivated) {
    return { authenticated: true, user };
  }
  return { authenticated: false, user: null };
}

/**
 * Server Action: Check if client has a valid session cookie
 */
export async function checkSessionAction(): Promise<boolean> {
  const { authenticated } = await checkSessionUserAction();
  return authenticated;
}

/**
 * Server Action: Get current authenticated session user
 */
export async function getCurrentUserAction(): Promise<SessionUser | null> {
  const cookieStore = await cookies();
  const sessionCookie = cookieStore.get(COOKIE_NAME);
  if (!sessionCookie?.value) return null;
  const user = getSessionUserFromToken(sessionCookie.value);
  if (!user) return null;
  const supabase = getServerSupabase();
  if (!supabase) {
    return allowsLocalAuth() && user.userId === OWNER_USER_ID &&
      user.sessionVersion === localSessionVersion && !user.isDeactivated ? user : null;
  }

  const { data, error } = await supabase.from('app_users')
    .select('id, username, role, deactivated_at, session_version')
    .eq('id', user.userId)
    .maybeSingle();

  if (error || !data || !isValidUuid(data.session_version) || data.session_version !== user.sessionVersion ||
      Boolean(data.deactivated_at) !== Boolean(user.isDeactivated)) return null;

  return { ...user, username: data.username, role: data.role === 'owner' ? 'owner' : 'member' };
}

export async function getVaultKeyAction(expectedUserId: string): Promise<string | null> {
  const user = await getCurrentUserAction();
  return user?.userId === expectedUserId && !user.isDeactivated ? deriveVaultKey(user.userId) : null;
}

/**
 * Revoke the current account's sessions and clear its cookie.
 */
export async function lockSessionAction(expectedUserId: string): Promise<{ success: boolean }> {
  const cookieStore = await cookies();
  const session = cookieStore.get(COOKIE_NAME)?.value;
  const user = session && getSessionUserFromToken(session);
  if (!user || user.userId !== expectedUserId) return { success: true };

  cookieStore.delete(COOKIE_NAME);
  const supabase = getServerSupabase();
  if (!supabase) {
    if (!allowsLocalAuth()) return { success: false };
    if (localSessionVersion === user.sessionVersion) localSessionVersion = crypto.randomUUID();
    return { success: true };
  }

  try {
    const { error } = await supabase.from('app_users')
      .update({ session_version: crypto.randomUUID() })
      .eq('id', user.userId).eq('session_version', user.sessionVersion);
    if (error) throw error;
    return { success: true };
  } catch (error) {
    getSafeAuthError(error, 'lockSessionAction error', 'Could not revoke the server session.');
    return { success: false };
  }
}

/**
 * Helper to ensure a server action is authenticated and return the user session
 */
export async function requireAuth(): Promise<SessionUser> {
  const user = await getCurrentUserAction();
  if (!user || !isValidUuid(user.userId)) {
    throw new Error('Unauthorized: Valid session required.');
  }
  if (user.isDeactivated) {
    throw new Error('ACCOUNT DEACTIVATED // Reactivation required to access application.');
  }
  return user;
}

/**
 * Server Action: Generate a 1-time invite token (Owner Only)
 */
export async function generateInviteAction(): Promise<{
  success: boolean;
  token?: string;
  error?: string;
}> {
  try {
    const user = await requireAuth();
    if (!isOwnerUser(user)) {
      return { success: false, error: 'Only the owner can generate friend invites.' };
    }

    const supabase = getServerSupabase();
    if (!supabase) {
      return { success: false, error: 'Database is not configured to generate invitations.' };
    }

    const rawToken = crypto.randomBytes(16).toString('hex');
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(); // 7 days

    const { error: insertErr } = await supabase.from('invitations').insert({
      token: rawToken,
      created_by: user.userId,
      expires_at: expiresAt,
    });
    if (insertErr) {
      console.error('generateInviteAction insertErr:', insertErr.message);
      return { success: false, error: 'Failed to save invitation.' };
    }

    // Sign the token cryptographically
    const signature = crypto.createHmac('sha256', SECRET_HMAC_KEY).update(rawToken).digest('hex');
    const fullToken = `${rawToken}.${signature}`;

    return { success: true, token: fullToken };
  } catch (err: unknown) {
    return { success: false, error: getSafeAuthError(err, 'generateInviteAction error', 'Failed to generate invite.') };
  }
}

/**
 * Server Action: Validate an invitation token before showing friend signup
 */
export async function validateInviteTokenAction(fullToken: string): Promise<{
  valid: boolean;
  error?: string;
}> {
  if (typeof fullToken !== 'string' || !/^[0-9a-f]{32}\.[0-9a-f]{64}$/.test(fullToken)) {
    return { valid: false, error: 'Invalid invitation link format.' };
  }

  const [rawToken, signature] = fullToken.split('.');
  const expectedSig = crypto.createHmac('sha256', SECRET_HMAC_KEY).update(rawToken).digest('hex');
  if (
    Buffer.byteLength(signature) !== expectedSig.length ||
    !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expectedSig))
  ) {
    return { valid: false, error: 'Corrupted or tampered invitation link.' };
  }

  const supabase = getServerSupabase();
  if (!supabase) {
    return { valid: false, error: 'Database is not configured.' };
  }

  try {
    const { data, error } = await supabase
      .from('invitations')
      .select('used_at, expires_at')
      .eq('token', rawToken)
      .maybeSingle();

    if (error || !data) {
      return { valid: false, error: 'Invalid or unknown invitation link.' };
    }
    if (data.used_at) {
      return { valid: false, error: 'This invitation has already been used.' };
    }
    if (new Date(data.expires_at).getTime() < Date.now()) {
      return { valid: false, error: 'This invitation has expired.' };
    }
  } catch {
    return { valid: false, error: 'Failed to verify invitation link.' };
  }

  return { valid: true };
}

/**
 * Server Action: Complete friend registration using invite token and private 6-digit PIN
 */
export async function completeInviteSetupAction(
  fullToken: string,
  username: string,
  pin: string
): Promise<{
  success: boolean;
  error?: string;
  user?: SessionUser;
}> {
  const cleanUsername = typeof username === 'string' ? username.trim() : '';
  if (cleanUsername.length < 2 || cleanUsername.length > 80) {
    return { success: false, error: 'Please enter a display name between 2 and 80 characters.' };
  }
  if (!isValidPinFormat(pin)) {
    return { success: false, error: 'PIN must be exactly 6 numeric digits.' };
  }

  try {
    const attempt = await reserveAttempt();
    if (attempt.waitSeconds) return lockoutError(attempt.waitSeconds);
    const tokenValidation = await validateInviteTokenAction(fullToken);
    if (!tokenValidation.valid) return { success: false, error: tokenValidation.error };

    const supabase = getServerSupabase();
    if (!supabase) return { success: false, error: RETRY_ERROR };
    const cookieStore = await cookies();

    const hashedPin = await hashPinScrypt(pin);
    const [rawToken] = fullToken.split('.');
    const nowIso = new Date().toISOString();

    // Atomic claim of invitation token (Prevents race conditions)
    const { data: claimedInvite, error: claimErr } = await supabase
      .from('invitations')
      .update({ used_at: nowIso })
      .eq('token', rawToken)
      .is('used_at', null)
      .gt('expires_at', nowIso)
      .select('id')
      .maybeSingle();

    if (claimErr || !claimedInvite) {
      return { success: false, error: 'This invitation has already been used or has expired.' };
    }

    // Insert new user with per-user salted Scrypt hash
    const newUserPayload = {
      username: cleanUsername,
      pin_hash: hashedPin,
      role: 'member' as const,
      last_login_at: nowIso,
    };

    const { data: newUser, error: insertErr } = await supabase
      .from('app_users')
      .insert(newUserPayload)
      .select('id, username, session_version')
      .single();

    if (insertErr || !newUser) {
      // Revert the atomic claim if user creation failed
      await supabase
        .from('invitations')
        .update({ used_at: null })
        .eq('id', claimedInvite.id);
      if (insertErr?.code === '23505') {
        return {
          success: false,
          error: 'Unable to complete registration with the provided details. Please choose a different account name.',
        };
      }
      throw insertErr || new Error('Failed to create user');
    }

    // Associate created user with the claimed invitation
    await supabase
      .from('invitations')
      .update({ used_by: newUser.id })
      .eq('id', claimedInvite.id);

    // Issue session cookie for the new user immediately
    const sessionUser: SessionUser = {
      userId: newUser.id,
      username: newUser.username,
      role: 'member',
      sessionVersion: newUser.session_version,
    };
    cookieStore.set(COOKIE_NAME, createSessionToken(sessionUser), COOKIE_OPTS);

    return { success: true, user: sessionUser };
  } catch (err: unknown) {
    return { success: false, error: getSafeAuthError(err, 'completeInviteSetupAction error', 'Failed to complete registration.') };
  }
}

/**
 * Server Action: Change / Upgrade current user's PIN to a 6-digit Scrypt-hashed PIN (Zero Data Loss)
 */
export async function changePinAction(
  currentPin: string,
  newPin: string,
  expectedUserId: string,
): Promise<{
  success: boolean;
  error?: string;
}> {
  try {
    const user = await requireAuth();
    assertExpectedAccount(user, expectedUserId);
    if (!isValidPinFormat(currentPin, true) || !isValidPinFormat(newPin)) {
      return { success: false, error: 'Enter your current PIN and a new 6-digit PIN.' };
    }
    if (isOwnerUser(user) && isBlockedOwnerPin(newPin.trim())) {
      return { success: false, error: 'Choose a different owner PIN.' };
    }

    const supabase = getServerSupabase();
    if (!supabase) return { success: false, error: 'Database connection required to update PIN.' };
    const attempt = await reserveAttempt(user.username);
    if (attempt.waitSeconds) return lockoutError(attempt.waitSeconds);

    const { data: row, error: lookupError } = await supabase.from('app_users')
      .select('id, pin_hash').eq('id', user.userId).eq('session_version', user.sessionVersion).maybeSingle();
    if (lookupError) throw lookupError;
    if (!row || !(await matchesAccountPin(currentPin, row))) {
      return { success: false, error: 'Current PIN is incorrect.' };
    }

    const sessionVersion = crypto.randomUUID();
    const now = new Date().toISOString();
    const { data: updated, error } = await supabase.from('app_users')
      .update({ pin_hash: await hashPinScrypt(newPin), updated_at: now, pin_changed_at: now, session_version: sessionVersion })
      .eq('id', user.userId).eq('session_version', user.sessionVersion).eq('pin_hash', row.pin_hash)
      .select('id').maybeSingle();
    if (error) throw error;
    if (!updated) return { success: false, error: 'Account credentials changed. Please try again.' };

    const cookieStore = await cookies();
    cookieStore.set(COOKIE_NAME, createSessionToken({ ...user, issuedAt: Date.now(), sessionVersion }), COOKIE_OPTS);
    return { success: true };
  } catch (err: unknown) {
    return { success: false, error: getSafeAuthError(err, 'changePinAction error', 'Failed to update PIN.') };
  }
}

/**
 * Server Action: Reactivate account during the 7-day deactivation grace period
 * Clears deactivated_at = NULL in app_users, updates last_login_at = NOW(), sets standard session cookie.
 */
export async function reactivateAccountAction(expectedUserId: string): Promise<{
  success: boolean;
  error?: string;
  user?: SessionUser;
}> {
  try {
    const currentUser = await getCurrentUserAction();
    if (!currentUser?.isDeactivated) {
      return { success: false, error: 'Unauthorized: Valid session required.' };
    }
    assertExpectedAccount(currentUser, expectedUserId);
    const targetId = currentUser.userId;

    const supabase = getServerSupabase();
    if (!supabase) {
      return { success: false, error: 'Database connection failed.' };
    }

    const nowIso = new Date().toISOString();
    const sessionVersion = crypto.randomUUID();
    const { data: updatedUser, error } = await supabase
      .from('app_users')
      .update({
        deactivated_at: null,
        session_version: sessionVersion,
        last_login_at: nowIso,
        updated_at: nowIso,
      })
      .eq('id', targetId)
      .eq('session_version', currentUser.sessionVersion)
      .gt('deactivated_at', new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString())
      .select('id, username, role')
      .maybeSingle();

    if (error) {
      console.error('reactivateAccountAction error:', error.message);
      return { success: false, error: 'Failed to reactivate account.' };
    }
    if (!updatedUser) return { success: false, error: 'Account is no longer eligible for reactivation.' };
    const sessionUser: SessionUser = {
      userId: updatedUser.id,
      username: updatedUser.username,
      role: updatedUser.role,
      isDeactivated: false,
      sessionVersion,
    };

    const cookieStore = await cookies();
    cookieStore.set(COOKIE_NAME, createSessionToken(sessionUser), COOKIE_OPTS);

    return { success: true, user: sessionUser };
  } catch (err: unknown) {
    return { success: false, error: getSafeAuthError(err, 'reactivateAccountAction error', 'Failed to reactivate account.') };
  }
}

/**
 * Server Action: Deactivate current user account (Start 7-day countdown toward permanent hard delete)
 * Verifies caller PIN, verifies user is not owner, sets deactivated_at = NOW(), clears session cookie.
 */
export async function deactivateAccountAction(enteredPin: string, expectedUserId: string): Promise<{
  success: boolean;
  error?: string;
}> {
  try {
    const user = await requireAuth();
    assertExpectedAccount(user, expectedUserId);

    if (isOwnerUser(user)) {
      return { success: false, error: 'The Master Owner account cannot be deactivated.' };
    }

    if (!isValidPinFormat(enteredPin, true)) {
      return { success: false, error: 'PIN must be 6 digits (or 4-digit legacy PIN).' };
    }
    const attempt = await reserveAttempt(user.username);
    if (attempt.waitSeconds) return lockoutError(attempt.waitSeconds);

    const cleanPin = enteredPin.trim();

    const supabase = getServerSupabase();
    if (!supabase) {
      return { success: false, error: 'Database connection failed.' };
    }

    // Verify PIN matches current user's PIN in app_users
    const { data: userRecord, error: fetchErr } = await supabase
      .from('app_users')
      .select('id, pin_hash')
      .eq('id', user.userId)
      .maybeSingle();

    if (fetchErr || !userRecord) {
      return { success: false, error: 'User record not found.' };
    }

    const isPinValid = await verifyPinHash(cleanPin, userRecord.pin_hash);

    if (!isPinValid) {
      return { success: false, error: 'Incorrect PIN. Deactivation cancelled.' };
    }

    const nowIso = new Date().toISOString();
    const { data: updated, error: updateErr } = await supabase
      .from('app_users')
      .update({
        deactivated_at: nowIso,
        session_version: crypto.randomUUID(),
        updated_at: nowIso,
      })
      .eq('id', user.userId)
      .eq('session_version', user.sessionVersion)
      .eq('pin_hash', userRecord.pin_hash)
      .is('deactivated_at', null)
      .select('id')
      .maybeSingle();

    if (updateErr) {
      if (updateErr.message?.includes('deactivated_at') || updateErr.code === '42703' || updateErr.code === 'PGRST100') {
        return {
          success: false,
          error: 'Database schema migration pending. Column "deactivated_at" is missing in Supabase.',
        };
      }
      console.error('deactivateAccountAction updateErr:', updateErr.message);
      return { success: false, error: 'Failed to deactivate account.' };
    }
    if (!updated) return { success: false, error: 'Account credentials changed. Please try again.' };

    const cookieStore = await cookies();
    cookieStore.delete(COOKIE_NAME);

    return { success: true };
  } catch (err: unknown) {
    return { success: false, error: getSafeAuthError(err, 'deactivateAccountAction error', 'Failed to deactivate account.') };
  }
}

