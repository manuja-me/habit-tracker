import { OWNER_USER_ID } from '../types';

const legacyPrefixes = {
  habits: 'zenith_habits',
  logs: 'zenith_logs',
  notes: 'zenith_day_notes',
  noteDates: 'zenith_day_notes_meta',
  projects: 'zenith_projects_v1',
  pending: 'zenith_pending_keys',
} as const;

type CacheField = keyof typeof legacyPrefixes;
type Cache = Partial<Record<CacheField, string | null>>;
type CacheStatus = 'ready' | 'recovered' | 'memory-only';
type Vault = {
  userId: string;
  storage: { id: string; key: CryptoKey } | null;
  status: CacheStatus;
  values: Cache;
  queued?: { changes: Cache; write: Promise<void> };
};

let vault: Vault | null = null;
let generation = 0;
const writes = new Map<string, Promise<void>>();
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function storageKey(userId: string) {
  return `zenith_encrypted_cache_v1_${userId}`;
}

function encode(bytes: Uint8Array) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function decode(value: string) {
  return Uint8Array.from(atob(value), (character) => character.charCodeAt(0));
}

async function readCache(id: string, key: CryptoKey): Promise<Cache> {
  const stored = localStorage.getItem(id);
  if (!stored) return {};
  const { iv, ciphertext } = JSON.parse(stored);
  const plaintext = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: decode(iv), additionalData: encoder.encode(id) },
    key,
    decode(ciphertext),
  );
  const values = JSON.parse(decoder.decode(plaintext));
  if (!values || typeof values !== 'object' || Array.isArray(values)) throw new Error('Invalid local cache.');
  return values;
}

async function persistCache(id: string, key: CryptoKey, values: Cache) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: encoder.encode(id) },
    key,
    encoder.encode(JSON.stringify(values)),
  );
  localStorage.setItem(id, JSON.stringify({ iv: encode(iv), ciphertext: encode(new Uint8Array(ciphertext)) }));
}

async function withCacheLock<T>(userId: string, task: () => Promise<T>): Promise<T> {
  return navigator.locks ? await navigator.locks.request(storageKey(userId), task) : task();
}

async function migrateLegacyCache(userId: string, storage: NonNullable<Vault['storage']>, values: Cache) {
  const migratedKeys: string[] = [];
  let needsWrite = false;
  for (const field of Object.keys(legacyPrefixes) as CacheField[]) {
    const prefix = legacyPrefixes[field];
    const keys = [`${prefix}_${userId}`];
    if (userId === OWNER_USER_ID && field !== 'pending') {
      keys.push(`${prefix}_owner`, field === 'projects' ? prefix : `${prefix}_v1`);
    }
    for (const oldKey of keys) {
      const value = localStorage.getItem(oldKey);
      if (value === null) continue;
      migratedKeys.push(oldKey);
      if (values[field] === undefined) {
        values[field] = value;
        needsWrite = true;
      }
    }
  }
  if (needsWrite) await persistCache(storage.id, storage.key, values);
  for (const oldKey of migratedKeys) localStorage.removeItem(oldKey);
}

export async function openVaultCache(userId: string, secret: string): Promise<CacheStatus | null> {
  if (vault?.userId === userId) return vault.status;
  const opening = ++generation;
  vault = null;

  let opened: Vault;
  try {
    const keyBytes = Uint8Array.from(secret.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));
    const key = await crypto.subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['encrypt', 'decrypt']);
    await writes.get(userId)?.catch(() => {});
    opened = await withCacheLock(userId, async (): Promise<Vault> => {
      const primaryId = storageKey(userId);
      let id = primaryId;
      let status: CacheStatus = 'ready';
      let values: Cache;
      try {
        values = await readCache(id, key);
      } catch {
        // Leave the original record in place so it can still be opened with its original key.
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', keyBytes));
        const keyId = Array.from(digest.subarray(0, 16), (byte) => byte.toString(16).padStart(2, '0')).join('');
        id = `${primaryId}_recovery_${keyId}`;
        status = 'recovered';
        values = await readCache(id, key);
      }

      const storage = { id, key };
      if (opening === generation) await migrateLegacyCache(userId, storage, values);
      return { userId, storage, values, status };
    });
  } catch {
    // An unavailable cache must not prevent access to authenticated cloud data.
    opened = { userId, storage: null, values: {}, status: 'memory-only' };
  }

  if (opening !== generation) return null;
  vault = opened;
  return opened.status;
}

export function closeVaultCache() {
  generation++;
  vault = null;
}

export function readVaultField(userId: string | undefined, field: CacheField): string | null {
  return vault && userId === vault.userId ? vault.values[field] ?? null : null;
}

export function saveVaultFields(userId: string | undefined, changes: Cache): Promise<void> {
  const current = vault;
  if (!current || current.userId !== userId) return Promise.reject(new Error('The local cache is locked.'));
  Object.assign(current.values, changes);
  const storage = current.storage;
  if (!storage) return Promise.resolve();
  if (current.queued) {
    Object.assign(current.queued.changes, changes);
    return current.queued.write;
  }

  // Batch changes submitted together so data and its pending-write metadata reach disk together.
  const batch = { ...changes };
  const previous = writes.get(current.userId) ?? Promise.resolve();
  const write = previous.catch(() => {}).then(() => {
    current.queued = undefined;
    return withCacheLock(current.userId, async () => {
      const stored = await readCache(storage.id, storage.key);
      await persistCache(storage.id, storage.key, { ...stored, ...batch });
    });
  });
  current.queued = { changes: batch, write };
  writes.set(current.userId, write);
  void write.catch(() => {}).finally(() => {
    if (writes.get(current.userId) === write) writes.delete(current.userId);
  });
  return write;
}
