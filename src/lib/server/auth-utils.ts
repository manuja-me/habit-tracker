import crypto from 'crypto';
import net from 'net';
import { OWNER_USER_ID } from '../types';

export { OWNER_USER_ID };

function scryptAsync(
  password: crypto.BinaryLike,
  salt: crypto.BinaryLike,
  keylen: number,
  options: crypto.ScryptOptions
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, keylen, options, (err, derivedKey) => {
      if (err) reject(err);
      else resolve(derivedKey);
    });
  });
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuid(id?: string | null): boolean {
  return typeof id === 'string' && UUID_RE.test(id.trim());
}

const DEFAULT_SALT = 'zenith_server_salt_88f2_secret';
const DEFAULT_HMAC_SECRET = 'zenith_session_hmac_secret_key_44b1c8';
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 };
const SCRYPT_KEYLEN = 64;

export const PIN_SALT = process.env.PIN_SALT || DEFAULT_SALT;
export const SECRET_HMAC_KEY = process.env.SESSION_SECRET || process.env.SECRET_HMAC_KEY || DEFAULT_HMAC_SECRET;

export function isBlockedOwnerPin(pin: string): boolean {
  return ['1001', '100100', '123456', '654321', '123123', '112233', '121212', '111111', '000000'].includes(pin)
    || /^(\d)\1{5}$/.test(pin);
}

const vaultSecret = PIN_SALT === DEFAULT_SALT ? crypto.randomBytes(32) : PIN_SALT;

export function deriveVaultKey(userId: string): string {
  return crypto.createHmac('sha256', vaultSecret).update(`zenith-vault-v1:${userId}`).digest('hex');
}

const rawMasterPin = process.env.APP_SECRET_PIN || process.env.MASTER_PIN;
const configuredMasterPin = (rawMasterPin || '1001').trim().replace(/^["']|["']$/g, '');
const masterPinSaltHex = crypto.randomBytes(16).toString('hex');
export const MASTER_PIN_HASH = `scrypt$${masterPinSaltHex}$${crypto
  .scryptSync(configuredMasterPin + PIN_SALT, masterPinSaltHex, SCRYPT_KEYLEN, SCRYPT_PARAMS)
  .toString('hex')}`;

const sessionSecretEnv = process.env.SESSION_SECRET || process.env.SECRET_HMAC_KEY;
if (process.env.NODE_ENV === 'production' && process.env.NEXT_PHASE !== 'phase-production-build') {
  const isPinSaltInsecure =
    !process.env.PIN_SALT ||
    !process.env.PIN_SALT.trim() ||
    PIN_SALT.trim() === DEFAULT_SALT;

  const isSessionSecretInsecure =
    !sessionSecretEnv ||
    !sessionSecretEnv.trim() ||
    SECRET_HMAC_KEY.trim() === DEFAULT_HMAC_SECRET;

  const isMasterPinInsecure =
    !rawMasterPin ||
    !rawMasterPin.trim() ||
    !/^\d{6}$/.test(configuredMasterPin) ||
    isBlockedOwnerPin(configuredMasterPin);

  if (isPinSaltInsecure || isSessionSecretInsecure || isMasterPinInsecure) {
    throw new Error(
      'FATAL SECURITY ERROR: Insecure default or missing PIN_SALT, SESSION_SECRET, or MASTER_PIN/APP_SECRET_PIN detected in production. You must define custom secrets in your environment variables.'
    );
  }
}
export const COOKIE_NAME = 'zenith_session_v1';

export interface SessionUser {
  userId: string;
  username: string;
  role: 'owner' | 'member';
  isDeactivated?: boolean;
  issuedAt?: number;
  sessionVersion: string;
}

export const RL_COOKIE_NAME = 'zenith_rl_v1';

export function getBackoffSeconds(failedCount: number): number {
  if (failedCount < 3) return 0;
  if (failedCount === 3) return 60; // 1 min lockout on 3rd failure
  if (failedCount === 4) return 300; // 5 min lockout on 4th failure
  if (failedCount === 5) return 900; // 15 min lockout on 5th failure
  if (failedCount < 10) return 1800; // 30 min lockout for 6-9 failures
  return 86400; // 24 hours lockout on 10+ failures
}

// In-memory rate limiting map for failed attempts (keyed by client identifier)
interface RateLimitRecord {
  count: number;
  lockedUntil: number;
  lastAttempt: number;
}

const RATE_LIMIT_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours of inactivity resets failed attempt history
const rateLimitMap = new Map<string, RateLimitRecord>();

export function signRateLimitToken(count: number, lockedUntil: number): string {
  const payload = `${count}:${lockedUntil}`;
  const sig = crypto.createHmac('sha256', SECRET_HMAC_KEY).update(payload).digest('hex');
  return `${payload}.${sig}`;
}

export function parseRateLimitToken(token?: string): { count: number; lockedUntil: number } | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  if (!payload || !sig) return null;
  const expectedSig = crypto.createHmac('sha256', SECRET_HMAC_KEY).update(payload).digest('hex');
  if (
    Buffer.byteLength(sig) !== expectedSig.length ||
    !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expectedSig))
  ) {
    return null;
  }
  const subparts = payload.split(':');
  if (subparts.length !== 2) return null;
  const count = parseInt(subparts[0], 10);
  const lockedUntil = parseInt(subparts[1], 10);
  if (isNaN(count) || isNaN(lockedUntil) || count < 0 || lockedUntil < 0) return null;
  return { count, lockedUntil };
}

export function checkRateLimit(
  key: string,
  cookieToken?: string
): { allowed: boolean; waitSeconds?: number; currentCount: number; lockedUntil: number } {
  const now = Date.now();
  const rawMemory = rateLimitMap.get(key);
  const isMemoryExpired = rawMemory?.lastAttempt ? now - rawMemory.lastAttempt > RATE_LIMIT_TTL_MS : false;
  if (isMemoryExpired) {
    rateLimitMap.delete(key);
  }
  const memoryRecord = (!rawMemory || isMemoryExpired) ? { count: 0, lockedUntil: 0 } : rawMemory;
  const cookieRecord = parseRateLimitToken(cookieToken) || { count: 0, lockedUntil: 0 };

  const effectiveCount = Math.max(memoryRecord.count, cookieRecord.count);
  const effectiveLockedUntil = Math.max(memoryRecord.lockedUntil, cookieRecord.lockedUntil);

  if (effectiveLockedUntil > now) {
    const waitSeconds = Math.ceil((effectiveLockedUntil - now) / 1000);
    return { allowed: false, waitSeconds, currentCount: effectiveCount, lockedUntil: effectiveLockedUntil };
  }

  // Lockout has ended (or never occurred). Client is allowed to make their next attempt.
  // Note: We DO NOT delete memoryRecord here so that if the next attempt fails,
  // progressive backoff escalation is maintained even if the client omits cookies.
  return { allowed: true, currentCount: effectiveCount, lockedUntil: 0 };
}

export const SESSION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export function normalizeIp(ip: string): string | null {
  if (!ip || typeof ip !== 'string') return null;
  let cleaned = ip.trim();
  // Strip port from IPv4 (e.g., "192.0.2.1:12345" -> "192.0.2.1")
  if (/^(\d{1,3}\.){3}\d{1,3}:\d+$/.test(cleaned)) {
    cleaned = cleaned.split(':')[0];
  }
  // Strip port and brackets from IPv6 (e.g., "[2001:db8::1]:12345" -> "2001:db8::1")
  if (cleaned.startsWith('[') && cleaned.includes(']')) {
    cleaned = cleaned.slice(1, cleaned.indexOf(']'));
  }
  if (net.isIP(cleaned) === 0) {
    return null;
  }
  return cleaned;
}

export function getClientIp(headerList: { get(name: string): string | null }): string {
  // Only trust Vercel edge header if running on Vercel platform
  if (process.env.VERCEL) {
    const vercelIp = headerList.get('x-vercel-forwarded-for');
    if (vercelIp?.trim()) {
      const parts = vercelIp.split(',').map((p) => p.trim()).filter(Boolean);
      const rightmost = parts.length > 0 ? normalizeIp(parts[parts.length - 1]) : null;
      if (rightmost) return rightmost;
    }
  }

  if (process.env.TRUST_PROXY === 'true') {
    // Right-most entry in x-forwarded-for represents the most trusted upstream hop appended by reverse proxies
    const forwarded = headerList.get('x-forwarded-for');
    if (forwarded?.trim()) {
      const parts = forwarded.split(',').map((p) => p.trim()).filter(Boolean);
      if (parts.length > 0) {
        const rightmost = normalizeIp(parts[parts.length - 1]);
        if (rightmost) return rightmost;
      }
    }

    // Fallback to direct reverse proxy real IP if x-forwarded-for was not provided or rightmost hop was invalid
    const realIp = headerList.get('x-real-ip');
    if (realIp?.trim()) {
      const normalized = normalizeIp(realIp.trim());
      if (normalized) return normalized;
    }
  }

  return '127.0.0.1';
}

function pruneStaleRateLimits(now: number) {
  if (rateLimitMap.size > 2000) {
    for (const [k, v] of rateLimitMap.entries()) {
      const lastTime = v.lastAttempt || v.lockedUntil || 0;
      if (lastTime > 0 && now - lastTime > RATE_LIMIT_TTL_MS) {
        rateLimitMap.delete(k);
      }
    }
    if (rateLimitMap.size > 10000) {
      const keysToDelete = Array.from(rateLimitMap.keys()).slice(0, 2000);
      for (const k of keysToDelete) {
        rateLimitMap.delete(k);
      }
    }
  }
}

export function recordFailedAttempt(
  key: string,
  cookieToken?: string
): { count: number; lockedUntil: number; waitSeconds: number; token: string } {
  const now = Date.now();
  pruneStaleRateLimits(now);

  const rawMemory = rateLimitMap.get(key);
  const isMemoryExpired = rawMemory?.lastAttempt ? now - rawMemory.lastAttempt > RATE_LIMIT_TTL_MS : false;
  const memoryRecord = (!rawMemory || isMemoryExpired) ? { count: 0, lockedUntil: 0 } : rawMemory;
  const cookieRecord = parseRateLimitToken(cookieToken) || { count: 0, lockedUntil: 0 };

  const nextCount = Math.max(memoryRecord.count, cookieRecord.count) + 1;
  const backoffSec = getBackoffSeconds(nextCount);
  const lockedUntil = backoffSec > 0 ? now + backoffSec * 1000 : 0;

  const newRecord: RateLimitRecord = { count: nextCount, lockedUntil, lastAttempt: now };
  rateLimitMap.set(key, newRecord);

  const token = signRateLimitToken(nextCount, lockedUntil);
  return { count: nextCount, lockedUntil, waitSeconds: backoffSec, token };
}

export function resetFailedAttempts(key: string) {
  rateLimitMap.delete(key);
}

export function hashPin(pin: string): string {
  return crypto.createHash('sha256').update(pin.trim() + PIN_SALT).digest('hex');
}

/**
 * Hash a PIN using memory-hard Scrypt with a unique 16-byte per-user random salt
 * Format: scrypt$<salt_hex>$<derived_key_hex>
 */
export async function hashPinScrypt(pin: string, customSaltHex?: string): Promise<string> {
  const saltHex = customSaltHex || crypto.randomBytes(16).toString('hex');
  const derivedKey = (
    await scryptAsync(pin.trim() + PIN_SALT, saltHex, SCRYPT_KEYLEN, SCRYPT_PARAMS)
  ) as Buffer;
  return `scrypt$${saltHex}$${derivedKey.toString('hex')}`;
}

export function isScryptHash(storedHash?: string | null): boolean {
  return Boolean(storedHash && storedHash.startsWith('scrypt$'));
}

/**
 * Timing-safe verification supporting both Scrypt per-user salted hashes and legacy SHA-256 hashes
 */
export async function verifyPinHash(enteredPin: string, storedHash: string): Promise<boolean> {
  if (!enteredPin || !storedHash) return false;
  const cleanPin = enteredPin.trim();

  if (storedHash.startsWith('scrypt$')) {
    const parts = storedHash.split('$');
    if (parts.length !== 3) return false;
    const [, saltHex, keyHex] = parts;
    if (!saltHex || !keyHex) return false;
    try {
      const derivedBuf = (await scryptAsync(cleanPin + PIN_SALT, saltHex, SCRYPT_KEYLEN, SCRYPT_PARAMS)) as Buffer;
      const storedBuf = Buffer.from(keyHex, 'hex');
      return derivedBuf.length === storedBuf.length && crypto.timingSafeEqual(derivedBuf, storedBuf);
    } catch {
      return false;
    }
  }

  // Legacy SHA-256 fallback (zero data loss for existing accounts before auto-upgrade)
  const computedLegacy = Buffer.from(hashPin(cleanPin));
  const storedLegacy = Buffer.from(storedHash);
  return computedLegacy.length === storedLegacy.length && crypto.timingSafeEqual(computedLegacy, storedLegacy);
}

/**
 * Validates whether a PIN is a valid 6-digit PIN (or legacy 4-digit PIN when allowLegacy4Digit=true)
 */
export function isValidPinFormat(pin: string, allowLegacy4Digit = false): boolean {
  if (!pin || typeof pin !== 'string') return false;
  const trimmed = pin.trim();
  if (/^\d{6}$/.test(trimmed)) return true;
  if (allowLegacy4Digit && /^\d{4}$/.test(trimmed)) return true;
  return false;
}

export function verifyMasterPin(enteredPin: string): Promise<boolean> {
  return verifyPinHash(enteredPin, MASTER_PIN_HASH);
}

export function createSessionToken(user: SessionUser): string {
  const payload = Buffer.from(
    JSON.stringify({
      userId: user.userId,
      username: user.username,
      role: user.role,
      isDeactivated: Boolean(user.isDeactivated),
      ts: user.issuedAt || Date.now(),
      sv: user.sessionVersion,
    })
  ).toString('base64url');

  const signature = crypto.createHmac('sha256', SECRET_HMAC_KEY).update(payload).digest('hex');
  return `${payload}.${signature}`;
}

export function getSessionUserFromToken(token: string): SessionUser | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, signature] = parts;
  if (!payload || !signature) return null;

  const expectedSignature = crypto.createHmac('sha256', SECRET_HMAC_KEY).update(payload).digest('hex');
  if (
    Buffer.byteLength(signature) !== expectedSignature.length ||
    !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expectedSignature))
  ) {
    return null;
  }

  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf-8'));
    if (!data || typeof data !== 'object' || !isValidUuid(data.sv)) return null;

    const now = Date.now();
    // Validate session expiration and timestamp validity (max 7 days lifetime, allow 60s future clock skew)
    if (
      typeof data.ts !== 'number' ||
      !Number.isFinite(data.ts) ||
      data.ts > now + 60000 ||
      now - data.ts > SESSION_MAX_AGE_MS
    ) {
      return null;
    }

    if (data.userId && typeof data.userId === 'string' && isValidUuid(data.userId)) {
      return {
        userId: data.userId.trim(),
        username: typeof data.username === 'string' ? data.username : 'user',
        role: data.role === 'owner' ? 'owner' : 'member',
        isDeactivated: Boolean(data.isDeactivated),
        issuedAt: data.ts,
        sessionVersion: data.sv,
      };
    }
  } catch {
    return null;
  }

  return null;
}

export function isOwnerUser(user: Pick<SessionUser, 'userId' | 'role'>): boolean {
  return user.role === 'owner' || user.userId === OWNER_USER_ID;
}

export function canAccessUserRecord(
  user: Pick<SessionUser, 'userId' | 'role'>,
  recordUserId?: string | null
): boolean {
  return recordUserId === user.userId || (isOwnerUser(user) && !recordUserId);
}

