import type { JWK } from '@supabase/supabase-js';

export interface CachedJwks {
  keys: JWK[];
}

export interface GetCachedJwksOptions {
  now?: number;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

// Matches JWKS_TTL (10 minutes) in @supabase/auth-js.
export const JWKS_CACHE_TTL_MS = 10 * 60 * 1000;
const DEFAULT_JWKS_FETCH_TIMEOUT_MS = 5000;

interface CacheEntry {
  jwks: CachedJwks;
  cachedAt: number;
}

const jwksCache = new Map<string, CacheEntry>();
const inFlightFetches = new Map<string, Promise<CachedJwks | null>>();

function normalizeSupabaseUrl(supabaseUrl: string): string {
  return supabaseUrl.trim().replace(/\/+$/, '');
}

function isValidJwksPayload(value: unknown): value is CachedJwks {
  return (
    typeof value === 'object' &&
    value !== null &&
    'keys' in value &&
    Array.isArray((value as { keys: unknown }).keys)
  );
}

export async function getCachedJwks(
  supabaseUrl: string,
  options?: GetCachedJwksOptions
): Promise<CachedJwks | null> {
  const normalizedUrl = normalizeSupabaseUrl(supabaseUrl);
  if (!normalizedUrl) return null;

  const now = options?.now ?? Date.now();
  const cached = jwksCache.get(normalizedUrl);
  if (cached && cached.cachedAt + JWKS_CACHE_TTL_MS > now) {
    return cached.jwks;
  }

  const existingFetch = inFlightFetches.get(normalizedUrl);
  if (existingFetch) {
    return existingFetch;
  }

  const fetchImpl = options?.fetchImpl ?? fetch;
  const timeoutMs = options?.timeoutMs ?? DEFAULT_JWKS_FETCH_TIMEOUT_MS;
  const endpoint = `${normalizedUrl}/auth/v1/.well-known/jwks.json`;

  let requestPromise: Promise<CachedJwks | null> | null = null;
  requestPromise = (async (): Promise<CachedJwks | null> => {
    try {
      const signal =
        typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
          ? AbortSignal.timeout(timeoutMs)
          : undefined;

      const res = await fetchImpl(endpoint, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal,
      });

      if (!res.ok) {
        return null;
      }

      const data: unknown = await res.json();
      if (!isValidJwksPayload(data)) {
        return null;
      }

      const jwks: CachedJwks = { keys: data.keys };
      if (inFlightFetches.get(normalizedUrl) === requestPromise) {
        jwksCache.set(normalizedUrl, {
          jwks,
          cachedAt: options?.now ?? Date.now(),
        });
      }
      return jwks;
    } catch {
      return null;
    } finally {
      if (inFlightFetches.get(normalizedUrl) === requestPromise) {
        inFlightFetches.delete(normalizedUrl);
      }
    }
  })();

  inFlightFetches.set(normalizedUrl, requestPromise);
  return requestPromise;
}

export function clearCachedJwks(supabaseUrl?: string): void {
  if (supabaseUrl === undefined) {
    jwksCache.clear();
    inFlightFetches.clear();
    return;
  }

  const normalizedUrl = normalizeSupabaseUrl(supabaseUrl);
  jwksCache.delete(normalizedUrl);
  inFlightFetches.delete(normalizedUrl);
}
