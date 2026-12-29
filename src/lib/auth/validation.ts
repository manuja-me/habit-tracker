const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const CONTROL_CHAR_RE = /[\u0000-\u001F\u007F]/;
const LOOPBACK_HOST_RE = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

export function isValidUuid(value: string | null | undefined): value is string {
  return typeof value === 'string' && UUID_RE.test(value);
}

export function isValidEmail(email: string | null | undefined): boolean {
  if (typeof email !== 'string') return false;
  const trimmed = email.trim();
  return trimmed.length >= 5 && trimmed.length <= 254 && EMAIL_RE.test(trimmed);
}

export function validateEmail(
  email: string
): { valid: true; email: string } | { valid: false; error: string } {
  if (typeof email !== 'string') {
    return { valid: false, error: 'Please enter a valid email address.' };
  }
  const normalized = email.trim().toLowerCase();
  if (!isValidEmail(normalized)) {
    return { valid: false, error: 'Please enter a valid email address.' };
  }
  return { valid: true, email: normalized };
}

export function validatePassword(password: string): { valid: boolean; error?: string } {
  if (typeof password !== 'string') {
    return { valid: false, error: 'Password is required.' };
  }
  if (password.length < 8) {
    return { valid: false, error: 'Password must be at least 8 characters.' };
  }
  if (password.length > 128) {
    return { valid: false, error: 'Password must be 128 characters or fewer.' };
  }
  return { valid: true };
}

export function validateDisplayName(name: string): { valid: boolean; error?: string } {
  if (typeof name !== 'string') {
    return { valid: false, error: 'Display name is required.' };
  }
  const trimmed = name.trim();
  if (trimmed.length < 2) {
    return { valid: false, error: 'Display name must be at least 2 characters.' };
  }
  if (trimmed.length > 80) {
    return { valid: false, error: 'Display name must be 80 characters or fewer.' };
  }
  return { valid: true };
}

/**
 * Blocks open redirects (CWE-601) and auth-page redirect loops.
 */
export function sanitizeRedirectPath(next: string | null | undefined): string {
  if (typeof next !== 'string') return '/';
  const trimmed = next.trim();
  if (
    !trimmed.startsWith('/') ||
    trimmed.startsWith('//') ||
    trimmed.includes('\\') ||
    CONTROL_CHAR_RE.test(trimmed)
  ) {
    return '/';
  }

  const pathname = trimmed.split(/[?#]/, 1)[0];
  if (pathname.includes(':')) return '/';
  if (pathname === '/login' || pathname === '/register') return '/';

  return trimmed;
}

export function isLoopbackHost(host: string | null | undefined): boolean {
  if (typeof host !== 'string') return false;
  return LOOPBACK_HOST_RE.test(host.trim());
}

export function parseConfiguredAppOrigin(rawUrl: string | null | undefined): string | null {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  try {
    const parsed = new URL(trimmed);
    const isLocal = parsed.protocol === 'http:' && isLoopbackHost(parsed.host);
    if ((isLocal || parsed.protocol === 'https:') && !parsed.username && !parsed.password) {
      return parsed.origin;
    }
  } catch {
    return null;
  }

  return null;
}

export function safeAvatarUrl(url: string | null | undefined): string | null {
  if (typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (!trimmed.startsWith('https://')) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Checks whether a verified JWT `amr` claim includes a password recovery method.
 * Supports both Supabase AMREntry[] (`{ method: 'recovery', timestamp }`) and RFC-8176 string[].
 */
export function hasRecoveryAmr(amr: unknown): boolean {
  if (!Array.isArray(amr)) return false;
  return amr.some((entry) => {
    if (typeof entry === 'string') {
      return entry.toLowerCase() === 'recovery';
    }
    if (entry && typeof entry === 'object' && 'method' in entry) {
      const method = (entry as { method?: unknown }).method;
      return typeof method === 'string' && method.toLowerCase() === 'recovery';
    }
    return false;
  });
}
