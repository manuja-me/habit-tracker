import type { Habit, HabitLog } from '../types';
import { isPlannerNoteExpired } from './date';
import { readVaultField, saveVaultFields } from './vault-cache';

export const INITIALIZED_KEY = 'zenith_initialized_v1';

export function readBrowserPreference(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeBrowserPreference(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Preferences are optional when storage is unavailable.
  }
}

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
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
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
    if (typeof content !== 'string' || !content.trim() || isPlannerNoteExpired(dateStr, createdAtIso, now)) {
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
  void saveVaultFields(userId, { habits: JSON.stringify(habits), logs: JSON.stringify(logs) })
    .catch((error) => console.error('Failed to save encrypted habits', error));
}

export function persistDayNotes(
  dayNotes: Record<string, string>,
  userId?: string
): Record<string, string> {
  let existingMeta: Record<string, string> = {};
  try {
    const rawMeta = readVaultField(userId, 'noteDates');
    if (rawMeta) existingMeta = JSON.parse(rawMeta);
  } catch {}
  const { dayNotes: cleanNotes, meta: cleanMeta } = pruneExpiredDayNotes(dayNotes, existingMeta);
  void saveVaultFields(userId, { notes: JSON.stringify(cleanNotes), noteDates: JSON.stringify(cleanMeta) })
    .catch((error) => console.error('Failed to save encrypted notes', error));
  return cleanNotes;
}

export function loadLocalData(userId: string): {
  habits: Habit[];
  logs: Record<string, HabitLog>;
  dayNotes: Record<string, string>;
} {
  try {
    const storedHabits = readVaultField(userId, 'habits');
    const storedLogs = readVaultField(userId, 'logs');
    const storedDayNotes = readVaultField(userId, 'notes');
    const storedDayNotesMeta = readVaultField(userId, 'noteDates');

    let habits: Habit[] = [];
    if (storedHabits) {
      try {
        const parsed = JSON.parse(storedHabits);
        if (Array.isArray(parsed)) habits = parsed.filter(habit => habit && typeof habit.id === 'string');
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
      void saveVaultFields(userId, {
        notes: JSON.stringify(prunedResult.dayNotes),
        noteDates: JSON.stringify(prunedResult.meta),
      }).catch((error) => console.error('Failed to prune encrypted notes', error));
    }

    return { habits, logs, dayNotes };
  } catch (e) {
    console.error('Failed to read encrypted cache', e);
    return { habits: [], logs: {}, dayNotes: {} };
  }
}
