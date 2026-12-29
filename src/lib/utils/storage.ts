import type { Habit, HabitLog, PausePeriod } from '../types';
import { isPlannerNoteExpired } from './date';
import { sanitizePausePeriods } from './pause-periods';

export const HABITS_STORAGE_KEY = 'zenith_habits_v1';
export const LOGS_STORAGE_KEY = 'zenith_logs_v1';
export const LOGS_WATERMARK_STORAGE_KEY = 'zenith_logs_watermark_v1';
export const HISTORY_LOADED_STORAGE_KEY = 'zenith_history_loaded_v1';
export const DAY_NOTES_STORAGE_KEY = 'zenith_day_notes_v1';
export const DAY_NOTES_META_STORAGE_KEY = 'zenith_day_notes_meta_v1';
export const PAUSE_PERIODS_STORAGE_KEY = 'zenith_pause_periods_v1';
export const QUARANTINED_WRITES_STORAGE_KEY = 'zenith_quarantined_writes_v1';
export const INITIALIZED_KEY = 'zenith_initialized_v1';
export const LAST_USER_KEY = 'zenith_last_user_id';
export const APP_SHELL_CACHE_NAME = 'zenith-shell-v1';
export const APP_SHELL_CACHE_PATH = '/';

export function generateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function getHabitsStorageKey(userId?: string): string {
  return userId ? `zenith_habits_${userId}` : HABITS_STORAGE_KEY;
}

export function getLogsStorageKey(userId?: string): string {
  return userId ? `zenith_logs_${userId}` : LOGS_STORAGE_KEY;
}

export function getLogsWatermarkStorageKey(userId?: string): string {
  return userId ? `zenith_logs_watermark_${userId}` : LOGS_WATERMARK_STORAGE_KEY;
}

export function getHistoryLoadedStorageKey(userId?: string): string {
  return userId ? `zenith_history_loaded_${userId}` : HISTORY_LOADED_STORAGE_KEY;
}

export function getDayNotesStorageKey(userId?: string): string {
  return userId ? `zenith_day_notes_${userId}` : DAY_NOTES_STORAGE_KEY;
}

export function getDayNotesMetaStorageKey(userId?: string): string {
  return userId ? `zenith_day_notes_meta_${userId}` : DAY_NOTES_META_STORAGE_KEY;
}

export function getPausePeriodsStorageKey(userId?: string): string {
  return userId ? `zenith_pause_periods_${userId}` : PAUSE_PERIODS_STORAGE_KEY;
}

export function getQuarantinedWritesStorageKey(userId?: string): string {
  return userId ? `zenith_quarantined_writes_${userId}` : QUARANTINED_WRITES_STORAGE_KEY;
}

export async function clearAppShellCache(): Promise<void> {
  if (typeof window === 'undefined') return;
  try {
    if (
      typeof navigator !== 'undefined' &&
      'serviceWorker' in navigator &&
      navigator.serviceWorker?.controller
    ) {
      navigator.serviceWorker.controller.postMessage({ type: 'CLEAR_APP_SHELL' });
    }
  } catch {}
  try {
    if ('caches' in window && window.caches) {
      if (typeof window.caches.open === 'function') {
        const cache = await window.caches.open(APP_SHELL_CACHE_NAME);
        if (cache && typeof cache.delete === 'function') {
          await cache.delete(APP_SHELL_CACHE_PATH).catch(() => {});
        }
      }
      if (typeof window.caches.delete === 'function') {
        await window.caches.delete(APP_SHELL_CACHE_NAME).catch(() => {});
      }
    }
  } catch {}
}

export function pruneExpiredDayNotes(
  dayNotes: Record<string, string>,
  meta: Record<string, string> = {},
  now: Date = new Date()
): {
  dayNotes: Record<string, string>;
  meta: Record<string, string>;
  pruned: boolean;
} {
  const cleanNotes: Record<string, string> = {};
  const cleanMeta: Record<string, string> = {};
  let pruned = false;

  for (const [dateStr, content] of Object.entries(dayNotes || {})) {
    const createdAtIso = meta[dateStr];
    if (
      typeof content !== 'string' ||
      !content.trim() ||
      isPlannerNoteExpired(dateStr, createdAtIso, now)
    ) {
      pruned = true;
      continue;
    }
    cleanNotes[dateStr] = content;
    cleanMeta[dateStr] = createdAtIso || now.toISOString();
  }

  return { dayNotes: cleanNotes, meta: cleanMeta, pruned };
}

export function persistLocalData(
  habits: Habit[],
  logs: Record<string, HabitLog>,
  userId?: string
): void {
  if (typeof window === 'undefined') return;
  try {
    if (userId) localStorage.setItem(LAST_USER_KEY, userId);
    localStorage.setItem(getHabitsStorageKey(userId), JSON.stringify(habits));
    localStorage.setItem(getLogsStorageKey(userId), JSON.stringify(logs));
  } catch (e) {
    console.error('Failed to save to localStorage', e);
  }
}

interface PendingLocalPersistence {
  habits: Habit[];
  logs: Record<string, HabitLog>;
  userId?: string;
}

let pendingPersistence: PendingLocalPersistence | null = null;
let persistDebounceTimer: ReturnType<typeof setTimeout> | null = null;
let persistIdleHandle: number | null = null;

function clearScheduledTimers(): void {
  if (persistDebounceTimer !== null) {
    clearTimeout(persistDebounceTimer);
    persistDebounceTimer = null;
  }
  if (
    persistIdleHandle !== null &&
    typeof window !== 'undefined' &&
    typeof window.cancelIdleCallback === 'function'
  ) {
    window.cancelIdleCallback(persistIdleHandle);
    persistIdleHandle = null;
  }
}

export function flushScheduledPersistLocalData(): boolean {
  clearScheduledTimers();
  const payload = pendingPersistence;
  if (!payload) return false;
  pendingPersistence = null;
  persistLocalData(payload.habits, payload.logs, payload.userId);
  return true;
}

export function cancelScheduledPersistLocalData(): void {
  clearScheduledTimers();
  pendingPersistence = null;
}

export function schedulePersistLocalData(
  habits: Habit[],
  logs: Record<string, HabitLog>,
  userId?: string,
  delayMs = 250
): void {
  if (typeof window === 'undefined') return;
  pendingPersistence = { habits, logs, userId };
  clearScheduledTimers();

  persistDebounceTimer = setTimeout(() => {
    persistDebounceTimer = null;
    if (!pendingPersistence) return;
    if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
      persistIdleHandle = window.requestIdleCallback(
        () => {
          persistIdleHandle = null;
          flushScheduledPersistLocalData();
        },
        { timeout: 1000 }
      );
    } else {
      flushScheduledPersistLocalData();
    }
  }, delayMs);
}
export function persistDayNotes(
  dayNotes: Record<string, string>,
  userId?: string
): Record<string, string> {
  if (typeof window === 'undefined') return dayNotes;
  try {
    if (userId) localStorage.setItem(LAST_USER_KEY, userId);
    let existingMeta: Record<string, string> = {};
    try {
      const rawMeta = localStorage.getItem(getDayNotesMetaStorageKey(userId));
      if (rawMeta) existingMeta = JSON.parse(rawMeta);
    } catch {}
    const { dayNotes: cleanNotes, meta: cleanMeta } = pruneExpiredDayNotes(dayNotes, existingMeta);
    localStorage.setItem(getDayNotesStorageKey(userId), JSON.stringify(cleanNotes));
    localStorage.setItem(getDayNotesMetaStorageKey(userId), JSON.stringify(cleanMeta));
    return cleanNotes;
  } catch (e) {
    console.error('Failed to save day notes to localStorage', e);
    return dayNotes;
  }
}

export function persistPausePeriods(pausePeriods: PausePeriod[], userId?: string): PausePeriod[] {
  const cleanPeriods = sanitizePausePeriods(pausePeriods);
  if (typeof window === 'undefined') return cleanPeriods;
  try {
    if (userId) localStorage.setItem(LAST_USER_KEY, userId);
    localStorage.setItem(getPausePeriodsStorageKey(userId), JSON.stringify(cleanPeriods));
  } catch (e) {
    console.error('Failed to save pause periods to localStorage', e);
  }
  return cleanPeriods;
}

export function loadLocalData(userId?: string): {
  habits: Habit[];
  logs: Record<string, HabitLog>;
  dayNotes: Record<string, string>;
  pausePeriods: PausePeriod[];
} {
  if (typeof window === 'undefined') {
    return { habits: [], logs: {}, dayNotes: {}, pausePeriods: [] };
  }

  try {
    const storedHabits = localStorage.getItem(getHabitsStorageKey(userId));
    const storedLogs = localStorage.getItem(getLogsStorageKey(userId));
    const storedDayNotes = localStorage.getItem(getDayNotesStorageKey(userId));
    const storedDayNotesMeta = localStorage.getItem(getDayNotesMetaStorageKey(userId));
    const storedPausePeriods = localStorage.getItem(getPausePeriodsStorageKey(userId));

    let habits: Habit[] = [];
    if (storedHabits) {
      try {
        const parsed = JSON.parse(storedHabits);
        if (Array.isArray(parsed)) {
          habits = parsed.filter((habit) => habit && typeof habit.id === 'string');
        }
      } catch {}
    }

    let logs: Record<string, HabitLog> = {};
    if (storedLogs) {
      try {
        const parsed = JSON.parse(storedLogs);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) logs = parsed;
      } catch {}
    }

    let dayNotes: Record<string, string> = {};
    if (storedDayNotes) {
      try {
        const parsed = JSON.parse(storedDayNotes);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) dayNotes = parsed;
      } catch {}
    }

    let dayNotesMeta: Record<string, string> = {};
    if (storedDayNotesMeta) {
      try {
        dayNotesMeta = JSON.parse(storedDayNotesMeta) || {};
      } catch {}
    }

    const prunedResult = pruneExpiredDayNotes(dayNotes, dayNotesMeta);
    dayNotes = prunedResult.dayNotes;
    if (prunedResult.pruned) {
      try {
        localStorage.setItem(getDayNotesStorageKey(userId), JSON.stringify(prunedResult.dayNotes));
        localStorage.setItem(getDayNotesMetaStorageKey(userId), JSON.stringify(prunedResult.meta));
      } catch {}
    }

    let pausePeriods: PausePeriod[] = [];
    if (storedPausePeriods) {
      try {
        pausePeriods = sanitizePausePeriods(JSON.parse(storedPausePeriods));
      } catch {}
    }

    return { habits, logs, dayNotes, pausePeriods };
  } catch (e) {
    console.error('Failed to read from localStorage', e);
    return { habits: [], logs: {}, dayNotes: {}, pausePeriods: [] };
  }
}
