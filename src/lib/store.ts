'use client';

import { useEffect, useCallback, useSyncExternalStore } from 'react';
import type { ActionErrorKind, Habit, HabitLog, HabitLogStatus, PausePeriod } from './types';
import {
  getHabitsAndLogsAction,
  getHistoricalHabitLogsAction,
  saveHabitAction,
  deleteHabitAction,
  saveHabitLogAction,
  saveHabitLogsBatchAction,
  reorderHabitsAction,
  saveDayNoteAction,
  savePausePeriodsAction,
} from './server/actions';
import {
  generateId,
  INITIALIZED_KEY,
  LAST_USER_KEY,
  getHabitsStorageKey,
  getLogsStorageKey,
  getLogsWatermarkStorageKey,
  getHistoryLoadedStorageKey,
  getDayNotesStorageKey,
  getDayNotesMetaStorageKey,
  getPausePeriodsStorageKey,
  getQuarantinedWritesStorageKey,
  clearAppShellCache,
  persistLocalData,
  schedulePersistLocalData,
  flushScheduledPersistLocalData,
  cancelScheduledPersistLocalData,
  persistDayNotes,
  persistPausePeriods,
  pruneExpiredDayNotes,
  loadLocalData,
} from './utils/storage';
import { getHabitCreatedDateString, getTodayDateString, isPlannerNoteExpired } from './utils/date';
import { normalizeHabitLogNote } from './utils/habit-input';
import {
  mergePausePeriods,
  resumeEarlyFromPausePeriods,
  sanitizePausePeriods,
} from './utils/pause-periods';
import { normalizeHabitTimeOfDay } from './utils/time-of-day';
import { isAuthError } from './auth/errors';

export { generateId, clearAppShellCache };
export type { ActionErrorKind };

export interface QuarantinedWrite {
  key: string;
  kind: 'log' | 'habit' | 'note' | 'order';
  label: string;
  error: string;
  failedAt: string;
  userId: string;
}

export interface StoreUser {
  id: string;
  username: string;
  email?: string;
  avatarUrl?: string | null;
  provider?: string;
}

export interface InitialHabitStoreData {
  user: StoreUser;
  habits: Habit[];
  logs: Record<string, HabitLog>;
  dayNotes: Record<string, string>;
  pausePeriods?: PausePeriod[];
  lastActiveAt: string | null;
  isConfigured: boolean;
  syncedAt?: string;
  windowStartDate?: string;
  loadError?: string | null;
}

export interface HabitStoreState {
  habits: Habit[];
  activeHabits: Habit[];
  archivedHabits: Habit[];
  logs: Record<string, HabitLog>;
  habitLogVersions: Record<string, number>;
  dayNotes: Record<string, string>;
  pausePeriods: PausePeriod[];
  currentUser: StoreUser | null;
  lastAccountActiveAt: string | null;
  isLoading: boolean;
  isInitialSyncDone: boolean;
  isSyncing: boolean;
  isHistoryLoaded: boolean;
  isLoadingHistory: boolean;
  historyError: string | null;
  syncError: string | null;
  syncErrorKind: ActionErrorKind | null;
  isCloudReady: boolean;
  isOnline: boolean;
  pendingWriteCount: number;
  quarantinedWrites: QuarantinedWrite[];
}

const INITIAL_HABITS: Habit[] = [];
const INITIAL_ACTIVE_HABITS: Habit[] = [];
const INITIAL_ARCHIVED_HABITS: Habit[] = [];
const INITIAL_PAUSE_PERIODS: PausePeriod[] = [];
const EMPTY_QUARANTINED_WRITES: QuarantinedWrite[] = [];
const MAX_QUARANTINED_WRITES = 25;

export function createHabitStoreSnapshot(data: InitialHabitStoreData): HabitStoreState {
  const loadError = data.loadError ?? null;
  return {
    habits: data.habits,
    activeHabits: data.habits.filter((h) => !h.archived).sort((a, b) => a.order - b.order),
    archivedHabits: data.habits.filter((h) => h.archived).sort((a, b) => a.order - b.order),
    logs: data.logs,
    habitLogVersions: {},
    dayNotes: data.dayNotes,
    pausePeriods: data.pausePeriods
      ? sanitizePausePeriods(data.pausePeriods)
      : INITIAL_PAUSE_PERIODS,
    currentUser: data.user,
    lastAccountActiveAt: data.lastActiveAt,
    isLoading: false,
    isInitialSyncDone: !loadError,
    isSyncing: false,
    isHistoryLoaded: false,
    isLoadingHistory: false,
    historyError: null,
    syncError: loadError,
    syncErrorKind: loadError ? classifySyncError({ error: loadError }) : null,
    isCloudReady: data.isConfigured,
    isOnline: true,
    pendingWriteCount: 0,
    quarantinedWrites: EMPTY_QUARANTINED_WRITES,
  };
}

// Global in-memory state
let globalHabits: Habit[] = INITIAL_HABITS;
let globalLogs: Record<string, HabitLog> = {};
let globalHabitLogVersions: Record<string, number> = {};
let globalDayNotes: Record<string, string> = {};
let globalPausePeriods: PausePeriod[] = INITIAL_PAUSE_PERIODS;
let globalCurrentUser: StoreUser | null = null;
let globalLastAccountActiveAt: string | null = null;
let globalLogsWatermark: string | null = null;
let globalWindowStartDate: string | null = null;
let globalIsHistoryLoaded = false;
let globalIsLoadingHistory = false;
let globalHistoryError: string | null = null;
let globalIsCloudReady = true;
let globalIsSyncing = false;
let globalSyncError: string | null = null;
let globalSyncErrorKind: ActionErrorKind | null = null;
let globalIsOnline = true;
let globalPendingWriteCount = 0;
let globalQuarantinedWrites: QuarantinedWrite[] = EMPTY_QUARANTINED_WRITES;
let globalHydratedLoadError: string | null = null;
let isStorageLoaded = false;
let isInitialSyncDone = false;
let sessionGeneration = 0;
let listeners: Array<() => void> = [];

const MAX_WATERMARK_AGE_MS = 370 * 24 * 60 * 60 * 1000;
const MAX_FUTURE_WATERMARK_SKEW_MS = 5 * 60 * 1000;

function normalizeValidWatermark(
  value: string | null | undefined,
  nowMs: number = Date.now()
): string | null {
  if (!value || typeof value !== 'string') return null;
  const parsedMs = Date.parse(value);
  if (!Number.isFinite(parsedMs)) return null;
  if (nowMs - parsedMs > MAX_WATERMARK_AGE_MS) return null;
  if (parsedMs > nowMs + MAX_FUTURE_WATERMARK_SKEW_MS) return null;
  return value;
}

function areLogRecordsEqual(a: HabitLog | undefined, b: HabitLog): boolean {
  if (!a) return false;
  const statusA: HabitLogStatus =
    a.status === 'skipped' ? 'skipped' : a.completed ? 'completed' : 'incomplete';
  const statusB: HabitLogStatus =
    b.status === 'skipped' ? 'skipped' : b.completed ? 'completed' : 'incomplete';
  return (
    a.id === b.id &&
    a.habit_id === b.habit_id &&
    a.date === b.date &&
    a.completed === b.completed &&
    a.value === b.value &&
    statusA === statusB &&
    (a.note ?? null) === (b.note ?? null) &&
    a.created_at === b.created_at &&
    a.updated_at === b.updated_at
  );
}

function getLogsCutoffDateString(now: Date = new Date()): string {
  const cutoffDate = new Date(now);
  cutoffDate.setDate(cutoffDate.getDate() - 370);
  return cutoffDate.toISOString().split('T')[0];
}

function mergeServerLogs(
  currentLogs: Record<string, HabitLog>,
  serverLogs: Record<string, HabitLog>,
  activeHabitIds: Set<string>,
  mode: 'window' | 'delta',
  windowStartDate: string | undefined,
  habitsRemoved: boolean
): {
  logs: Record<string, HabitLog>;
  changed: boolean;
  deltaLogs: Record<string, HabitLog>;
  deletedKeys: string[];
} {
  const serverEntries = Object.entries(serverLogs);
  const deltaLogs: Record<string, HabitLog> = {};
  const deletedKeys: string[] = [];

  if (mode === 'delta') {
    const cutoffDateStr = getLogsCutoffDateString();
    for (const [key, log] of serverEntries) {
      if (!activeHabitIds.has(log.habit_id) || log.date < cutoffDateStr) continue;
      if (!areLogRecordsEqual(currentLogs[key], log)) {
        deltaLogs[key] = log;
      }
    }

    for (const [key, log] of Object.entries(currentLogs)) {
      if ((habitsRemoved && !activeHabitIds.has(log.habit_id)) || log.date < cutoffDateStr) {
        deletedKeys.push(key);
      }
    }
  } else {
    // Window mode: replace logs in [windowStartDate, ...] (or all logs if windowStartDate is omitted)
    // while preserving cached historical logs older than windowStartDate for active habits.
    for (const [key, log] of serverEntries) {
      if (!activeHabitIds.has(log.habit_id)) continue;
      if (!areLogRecordsEqual(currentLogs[key], log)) {
        deltaLogs[key] = log;
      }
    }

    for (const [key, log] of Object.entries(currentLogs)) {
      if (!activeHabitIds.has(log.habit_id)) {
        deletedKeys.push(key);
      } else if (!windowStartDate || log.date >= windowStartDate) {
        if (!(key in serverLogs)) {
          deletedKeys.push(key);
        }
      }
    }
  }

  if (Object.keys(deltaLogs).length === 0 && deletedKeys.length === 0) {
    return { logs: currentLogs, changed: false, deltaLogs: {}, deletedKeys: [] };
  }

  const nextLogs: Record<string, HabitLog> = { ...currentLogs };
  for (const key of deletedKeys) {
    delete nextLogs[key];
  }
  for (const [key, log] of Object.entries(deltaLogs)) {
    nextLogs[key] = log;
  }
  return { logs: nextLogs, changed: true, deltaLogs, deletedKeys };
}

const INITIAL_STATE: HabitStoreState = {
  habits: INITIAL_HABITS,
  activeHabits: INITIAL_ACTIVE_HABITS,
  archivedHabits: INITIAL_ARCHIVED_HABITS,
  logs: {},
  habitLogVersions: {},
  dayNotes: {},
  pausePeriods: INITIAL_PAUSE_PERIODS,
  currentUser: null,
  lastAccountActiveAt: null,
  isLoading: true,
  isInitialSyncDone: false,
  isSyncing: false,
  isHistoryLoaded: false,
  isLoadingHistory: false,
  historyError: null,
  syncError: null,
  syncErrorKind: null,
  isCloudReady: true,
  isOnline: true,
  pendingWriteCount: 0,
  quarantinedWrites: EMPTY_QUARANTINED_WRITES,
};

let storeSnapshot: HabitStoreState = INITIAL_STATE;
let cachedHabitsSource: Habit[] = INITIAL_HABITS;
let cachedActiveHabits: Habit[] = INITIAL_ACTIVE_HABITS;
let cachedArchivedHabits: Habit[] = INITIAL_ARCHIVED_HABITS;

function ensureHabitsCache(habits: Habit[]) {
  if (habits === cachedHabitsSource) {
    return;
  }
  cachedHabitsSource = habits;
  cachedActiveHabits = habits.filter((h) => !h.archived).sort((a, b) => a.order - b.order);
  cachedArchivedHabits = habits.filter((h) => h.archived).sort((a, b) => a.order - b.order);
}

function getActiveHabits(habits: Habit[]): Habit[] {
  ensureHabitsCache(habits);
  return cachedActiveHabits;
}

function getArchivedHabits(habits: Habit[]): Habit[] {
  ensureHabitsCache(habits);
  return cachedArchivedHabits;
}

function isSameStoreUser(a: StoreUser | null, b: StoreUser | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.id === b.id &&
    a.username === b.username &&
    a.email === b.email &&
    a.avatarUrl === b.avatarUrl &&
    a.provider === b.provider
  );
}

function bumpHabitLogVersions(habitIds: Iterable<string>) {
  let next: Record<string, number> | null = null;
  const seen = new Set<string>();
  for (const habitId of habitIds) {
    if (!habitId || seen.has(habitId)) continue;
    seen.add(habitId);
    if (!next) {
      next = { ...globalHabitLogVersions };
    }
    next[habitId] = (next[habitId] ?? 0) + 1;
  }
  if (next) {
    globalHabitLogVersions = next;
  }
}

function bumpAllHabitLogVersions() {
  const ids = new Set<string>(Object.keys(globalHabitLogVersions));
  for (const habit of globalHabits) {
    ids.add(habit.id);
  }
  for (const log of Object.values(globalLogs)) {
    ids.add(log.habit_id);
  }
  if (ids.size === 0) return;
  const next: Record<string, number> = {};
  for (const id of ids) {
    next[id] = (globalHabitLogVersions[id] ?? 0) + 1;
  }
  globalHabitLogVersions = next;
}

function updateStoreSnapshot() {
  const nextActiveHabits = getActiveHabits(globalHabits);
  const nextArchivedHabits = getArchivedHabits(globalHabits);
  const nextIsLoading = !isStorageLoaded;

  if (
    storeSnapshot.habits === globalHabits &&
    storeSnapshot.activeHabits === nextActiveHabits &&
    storeSnapshot.archivedHabits === nextArchivedHabits &&
    storeSnapshot.logs === globalLogs &&
    storeSnapshot.habitLogVersions === globalHabitLogVersions &&
    storeSnapshot.dayNotes === globalDayNotes &&
    storeSnapshot.pausePeriods === globalPausePeriods &&
    storeSnapshot.currentUser === globalCurrentUser &&
    storeSnapshot.lastAccountActiveAt === globalLastAccountActiveAt &&
    storeSnapshot.isLoading === nextIsLoading &&
    storeSnapshot.isInitialSyncDone === isInitialSyncDone &&
    storeSnapshot.isSyncing === globalIsSyncing &&
    storeSnapshot.isHistoryLoaded === globalIsHistoryLoaded &&
    storeSnapshot.isLoadingHistory === globalIsLoadingHistory &&
    storeSnapshot.historyError === globalHistoryError &&
    storeSnapshot.syncError === globalSyncError &&
    storeSnapshot.syncErrorKind === globalSyncErrorKind &&
    storeSnapshot.isCloudReady === globalIsCloudReady &&
    storeSnapshot.isOnline === globalIsOnline &&
    storeSnapshot.pendingWriteCount === globalPendingWriteCount &&
    storeSnapshot.quarantinedWrites === globalQuarantinedWrites
  ) {
    return;
  }

  storeSnapshot = {
    habits: globalHabits,
    activeHabits: nextActiveHabits,
    archivedHabits: nextArchivedHabits,
    logs: globalLogs,
    habitLogVersions: globalHabitLogVersions,
    dayNotes: globalDayNotes,
    pausePeriods: globalPausePeriods,
    currentUser: globalCurrentUser,
    lastAccountActiveAt: globalLastAccountActiveAt,
    isLoading: nextIsLoading,
    isInitialSyncDone,
    isSyncing: globalIsSyncing,
    isHistoryLoaded: globalIsHistoryLoaded,
    isLoadingHistory: globalIsLoadingHistory,
    historyError: globalHistoryError,
    syncError: globalSyncError,
    syncErrorKind: globalSyncErrorKind,
    isCloudReady: globalIsCloudReady,
    isOnline: globalIsOnline,
    pendingWriteCount: globalPendingWriteCount,
    quarantinedWrites: globalQuarantinedWrites,
  };
  for (const listener of listeners) {
    listener();
  }
}

interface CloudWriteResult {
  success: boolean;
  error?: string;
  errorKind?: ActionErrorKind;
  retryable?: boolean;
}
type CloudWrite = () => Promise<CloudWriteResult>;
interface PendingWriteEntry {
  run: CloudWrite;
  log?: HabitLog;
  userId?: string;
}
const MAX_CONCURRENT_WRITES = 4;
const pendingWrites = new Map<string, PendingWriteEntry>();
const pendingReorderedHabitIds = new Set<string>();
let activeWritePromise: Promise<boolean> | null = null;
let lastLocalMutationTime = 0;
let localRevision = 0;

const PERMANENT_ERROR_MESSAGES = new Set([
  'Habit not found.',
  'Replacement habit not found.',
  'The signed-in account changed. Please sign in again.',
  'Invalid authenticated user ID.',
  'Habit title is required.',
  'A habit cannot replace itself.',
  'Weekly frequency is only supported for build habits.',
  'Weekly target must be an integer between 1 and 7.',
]);

const PERMANENT_ERROR_PATTERN =
  /row-level security|permission denied|violates foreign key|violates check constraint|violates not-null constraint/i;

export function classifySyncError(result: {
  error?: string;
  errorKind?: ActionErrorKind;
  retryable?: boolean;
}): ActionErrorKind {
  if (
    result.errorKind === 'auth' ||
    result.errorKind === 'permanent' ||
    result.errorKind === 'retryable'
  ) {
    return result.errorKind;
  }
  const message = typeof result.error === 'string' ? result.error.trim() : '';
  if (message === 'Unauthorized: Valid session required.' || message.startsWith('Unauthorized:')) {
    return 'auth';
  }
  if (result.retryable === false) {
    return 'permanent';
  }
  if (
    PERMANENT_ERROR_MESSAGES.has(message) ||
    message.startsWith('Invalid ') ||
    PERMANENT_ERROR_PATTERN.test(message)
  ) {
    return 'permanent';
  }
  return 'retryable';
}

function describePendingKey(key: string): { kind: QuarantinedWrite['kind']; label: string } {
  if (key.startsWith('log:')) {
    const logKey = key.slice(4);
    const sepIdx = logKey.lastIndexOf('_');
    const habitId = sepIdx > 0 ? logKey.slice(0, sepIdx) : '';
    const dateStr = sepIdx > 0 ? logKey.slice(sepIdx + 1) : '';
    const habit = globalHabits.find((h) => h.id === habitId);
    const label = habit
      ? `${habit.title}${dateStr ? ` (${dateStr})` : ''}`
      : `Habit check-in${dateStr ? ` (${dateStr})` : ''}`;
    return { kind: 'log', label };
  }
  if (key.startsWith('habit:')) {
    const habitId = key.slice(6);
    const habit = globalHabits.find((h) => h.id === habitId);
    return { kind: 'habit', label: habit ? `Habit: ${habit.title}` : 'Deleted habit' };
  }
  if (key.startsWith('note:')) {
    const dateStr = key.slice(5);
    return { kind: 'note', label: `Planner note (${dateStr})` };
  }
  if (key === 'pause_periods') {
    return { kind: 'order', label: 'Pause periods' };
  }
  return { kind: 'order', label: 'Habit order' };
}

function loadQuarantinedWrites(userId: string): QuarantinedWrite[] {
  if (typeof window === 'undefined' || !userId) return EMPTY_QUARANTINED_WRITES;
  try {
    const raw = localStorage.getItem(getQuarantinedWritesStorageKey(userId));
    if (!raw) return EMPTY_QUARANTINED_WRITES;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return EMPTY_QUARANTINED_WRITES;
    const valid = parsed.filter(
      (item): item is QuarantinedWrite =>
        Boolean(item) &&
        typeof item.key === 'string' &&
        typeof item.label === 'string' &&
        typeof item.error === 'string' &&
        typeof item.failedAt === 'string' &&
        item.userId === userId
    );
    if (valid.length === 0) return EMPTY_QUARANTINED_WRITES;
    return valid.slice(-MAX_QUARANTINED_WRITES);
  } catch {
    return EMPTY_QUARANTINED_WRITES;
  }
}

function persistQuarantinedWrites(userId: string, writes: QuarantinedWrite[]) {
  if (typeof window === 'undefined' || !userId) return;
  try {
    const storageKey = getQuarantinedWritesStorageKey(userId);
    if (writes.length === 0) {
      localStorage.removeItem(storageKey);
    } else {
      localStorage.setItem(storageKey, JSON.stringify(writes.slice(-MAX_QUARANTINED_WRITES)));
    }
  } catch {}
}

function quarantinePendingWrite(key: string, userId: string, error: string) {
  pendingWrites.delete(key);
  if (key === 'order') pendingReorderedHabitIds.clear();
  schedulePersistPendingKeys(userId);

  const { kind, label } = describePendingKey(key);
  const nextEntry: QuarantinedWrite = {
    key,
    kind,
    label,
    error,
    failedAt: new Date().toISOString(),
    userId,
  };
  const filtered = globalQuarantinedWrites.filter((item) => item.key !== key);
  const bounded = [...filtered, nextEntry].slice(-MAX_QUARANTINED_WRITES);
  globalQuarantinedWrites = bounded;
  persistQuarantinedWrites(userId, bounded);
}

function buildPendingWriteEntry(key: string, userId: string): PendingWriteEntry | null {
  if (key.startsWith('log:')) {
    const logKey = key.slice(4);
    const log = globalLogs[logKey];
    if (!log) return null;
    return {
      run: () => saveHabitLogAction(log, userId),
      log,
      userId,
    };
  }
  if (key.startsWith('habit:')) {
    const habitId = key.slice(6);
    const habit = globalHabits.find((h) => h.id === habitId);
    if (habit) {
      return { run: () => saveHabitAction(habit, userId), userId };
    }
    return { run: () => deleteHabitAction(habitId, userId), userId };
  }
  if (key.startsWith('note:')) {
    const dateStr = key.slice(5);
    const content = globalDayNotes[dateStr] || '';
    return {
      run: () => saveDayNoteAction(dateStr, content, userId),
      userId,
    };
  }
  if (key === 'order') {
    return {
      run: () => reorderHabitsAction(globalHabits, userId),
      userId,
    };
  }
  if (key === 'pause_periods') {
    return {
      run: () => savePausePeriodsAction(globalPausePeriods, userId),
      userId,
    };
  }
  return null;
}

function isUnlocked() {
  return typeof window !== 'undefined' && !!globalCurrentUser;
}

const PENDING_KEYS_PERSIST_DELAY_MS = 250;
let pendingKeysDirty = false;
let pendingKeysUserId: string | null = null;
let pendingKeysGeneration = -1;
let pendingKeysDebounceTimer: ReturnType<typeof setTimeout> | null = null;
let pendingKeysIdleHandle: number | null = null;

function clearPendingKeysTimers(): void {
  if (pendingKeysDebounceTimer !== null) {
    clearTimeout(pendingKeysDebounceTimer);
    pendingKeysDebounceTimer = null;
  }
  if (
    pendingKeysIdleHandle !== null &&
    typeof window !== 'undefined' &&
    typeof window.cancelIdleCallback === 'function'
  ) {
    window.cancelIdleCallback(pendingKeysIdleHandle);
    pendingKeysIdleHandle = null;
  }
}

function cancelScheduledPendingKeysPersist(): void {
  clearPendingKeysTimers();
  pendingKeysDirty = false;
  pendingKeysUserId = null;
  pendingKeysGeneration = -1;
}

function flushPendingKeysPersistence(): boolean {
  clearPendingKeysTimers();
  if (!pendingKeysDirty) return false;
  const userId = pendingKeysUserId;
  const generation = pendingKeysGeneration;
  pendingKeysDirty = false;
  pendingKeysUserId = null;
  pendingKeysGeneration = -1;

  if (
    typeof window === 'undefined' ||
    !userId ||
    generation !== sessionGeneration ||
    globalCurrentUser?.id !== userId
  ) {
    return false;
  }

  try {
    const storageKey = `zenith_pending_keys_${userId}`;
    if (pendingWrites.size > 0) {
      localStorage.setItem(storageKey, JSON.stringify([...pendingWrites.keys()]));
    } else {
      localStorage.removeItem(storageKey);
    }
    return true;
  } catch {
    return false;
  }
}

function schedulePersistPendingKeys(userId: string): void {
  if (typeof window === 'undefined' || !userId) return;
  pendingKeysDirty = true;
  pendingKeysUserId = userId;
  pendingKeysGeneration = sessionGeneration;
  clearPendingKeysTimers();

  pendingKeysDebounceTimer = setTimeout(() => {
    pendingKeysDebounceTimer = null;
    if (!pendingKeysDirty) return;
    if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
      pendingKeysIdleHandle = window.requestIdleCallback(
        () => {
          pendingKeysIdleHandle = null;
          flushPendingKeysPersistence();
        },
        { timeout: 1000 }
      );
    } else {
      flushPendingKeysPersistence();
    }
  }, PENDING_KEYS_PERSIST_DELAY_MS);
}

function rehydratePendingWrites(userId: string) {
  if (typeof window === 'undefined' || !userId) return;
  flushPendingKeysPersistence();
  try {
    const raw = localStorage.getItem(`zenith_pending_keys_${userId}`);
    if (!raw) return;
    const keys: string[] = JSON.parse(raw);
    for (const key of keys) {
      if (pendingWrites.has(key)) continue;
      const entry = buildPendingWriteEntry(key, userId);
      if (entry) {
        pendingWrites.set(key, entry);
      }
    }
    if (pendingWrites.size > 0) {
      globalPendingWriteCount = pendingWrites.size;
    }
  } catch {}
}

async function runWithConcurrency(tasks: Array<() => Promise<void>>, limit: number) {
  let cursor = 0;
  const workerCount = Math.min(limit, tasks.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (cursor < tasks.length) {
        const index = cursor++;
        await tasks[index]();
      }
    })
  );
}

function flushPendingWrites() {
  if (activeWritePromise) return activeWritePromise;
  if (!pendingWrites.size) return Promise.resolve(true);
  if (!globalIsOnline) {
    globalPendingWriteCount = pendingWrites.size;
    updateStoreSnapshot();
    return Promise.resolve(false);
  }

  const generation = sessionGeneration;
  activeWritePromise = (async () => {
    let failure = '';
    let failureKind: ActionErrorKind | null = null;
    const recordFailure = (message: string, kind: ActionErrorKind) => {
      if (kind === 'auth') {
        failure = message;
        failureKind = 'auth';
      } else if (failureKind !== 'auth') {
        failure = message;
        failureKind = kind;
      }
    };
    const attempted = new Set<PendingWriteEntry>();
    while (generation === sessionGeneration && isUnlocked() && globalIsOnline) {
      const unattempted = [...pendingWrites.entries()].filter(([, entry]) => !attempted.has(entry));
      if (!unattempted.length) break;

      const pendingHabitIds = new Set(
        [...pendingWrites.keys()]
          .filter((key) => key.startsWith('habit:'))
          .map((key) => key.slice(6))
      );

      const readyLogEntries: Array<[string, PendingWriteEntry]> = [];
      const independentEntries: Array<[string, PendingWriteEntry]> = [];

      for (const item of unattempted) {
        const [key, entry] = item;
        if (key.startsWith('log:') && entry.log) {
          if (!pendingHabitIds.has(entry.log.habit_id)) {
            readyLogEntries.push(item);
          }
        } else {
          independentEntries.push(item);
        }
      }

      const tasks: Array<() => Promise<void>> = [];

      if (readyLogEntries.length > 0) {
        for (const [, entry] of readyLogEntries) {
          attempted.add(entry);
        }
        const batchLogs = readyLogEntries.map(([, entry]) => entry.log!);
        const batchUserId = readyLogEntries[0][1].userId ?? globalCurrentUser?.id;

        tasks.push(async () => {
          let result: CloudWriteResult & { missingHabitIds?: string[] };
          try {
            result = await saveHabitLogsBatchAction(batchLogs, batchUserId);
          } catch {
            result = {
              success: false,
              error: 'Could not save changes. Sync to retry.',
              errorKind: 'retryable',
              retryable: true,
            };
          }
          if (generation !== sessionGeneration) return;
          if (result.success) {
            const missingHabitIds = new Set(result.missingHabitIds ?? []);
            const prunedLogKeys: string[] = [];
            let removedAny = false;

            for (const [key, entry] of readyLogEntries) {
              if (pendingWrites.get(key) !== entry) continue;
              const habitId = entry.log!.habit_id;
              if (missingHabitIds.has(habitId)) {
                if (pendingWrites.has(`habit:${habitId}`)) {
                  attempted.delete(entry);
                  continue;
                }
                pendingWrites.delete(key);
                removedAny = true;
                prunedLogKeys.push(key.slice(4));
              } else {
                pendingWrites.delete(key);
                removedAny = true;
              }
            }

            if (prunedLogKeys.length > 0) {
              let logsChanged = false;
              const nextLogs = { ...globalLogs };
              for (const logKey of prunedLogKeys) {
                if (logKey in nextLogs) {
                  delete nextLogs[logKey];
                  logsChanged = true;
                }
              }
              if (logsChanged) {
                globalLogs = nextLogs;
                localRevision++;
                broadcastLogDelta({}, prunedLogKeys, globalLogsWatermark);
              }
              if (globalCurrentUser) {
                cancelScheduledPersistLocalData();
                persistLocalData(globalHabits, globalLogs, globalCurrentUser.id);
              }
            }
            if (removedAny && globalCurrentUser) {
              schedulePersistPendingKeys(globalCurrentUser.id);
              if (prunedLogKeys.length > 0) {
                flushPendingKeysPersistence();
              }
            }
            return;
          }

          const errorKind = classifySyncError(result);
          const errorMessage = result.error || 'Could not save changes. Sync to retry.';

          if (errorKind === 'permanent') {
            if (readyLogEntries.length === 1) {
              const [key, entry] = readyLogEntries[0];
              if (pendingWrites.get(key) === entry && globalCurrentUser) {
                quarantinePendingWrite(key, globalCurrentUser.id, errorMessage);
              }
              return;
            }

            // Isolate which log(s) in the batch are permanently rejected so valid logs still sync
            let removedAny = false;
            for (const [key, entry] of readyLogEntries) {
              if (generation !== sessionGeneration) return;
              if (pendingWrites.get(key) !== entry) continue;
              let itemResult: CloudWriteResult;
              try {
                itemResult = await entry.run();
              } catch {
                itemResult = {
                  success: false,
                  error: 'Could not save changes. Sync to retry.',
                  errorKind: 'retryable',
                  retryable: true,
                };
              }
              if (generation !== sessionGeneration) return;
              if (pendingWrites.get(key) !== entry) continue;
              if (itemResult.success) {
                pendingWrites.delete(key);
                removedAny = true;
              } else {
                const itemKind = classifySyncError(itemResult);
                const itemMsg = itemResult.error || 'Could not save changes. Sync to retry.';
                if (itemKind === 'permanent' && globalCurrentUser) {
                  quarantinePendingWrite(key, globalCurrentUser.id, itemMsg);
                } else {
                  recordFailure(itemMsg, itemKind);
                }
              }
            }
            if (removedAny && globalCurrentUser) {
              schedulePersistPendingKeys(globalCurrentUser.id);
            }
            return;
          }

          recordFailure(errorMessage, errorKind);
        });
      }

      for (const [key, entry] of independentEntries) {
        attempted.add(entry);
        tasks.push(async () => {
          let result: CloudWriteResult;
          try {
            result = await entry.run();
          } catch {
            result = {
              success: false,
              error: 'Could not save changes. Sync to retry.',
              errorKind: 'retryable',
              retryable: true,
            };
          }
          if (generation !== sessionGeneration) return;
          if (pendingWrites.get(key) !== entry) return;
          if (result.success) {
            pendingWrites.delete(key);
            if (key === 'order') pendingReorderedHabitIds.clear();
            if (globalCurrentUser) schedulePersistPendingKeys(globalCurrentUser.id);
          } else {
            const errorKind = classifySyncError(result);
            const errorMessage = result.error || 'Could not save changes. Sync to retry.';
            if (errorKind === 'permanent' && globalCurrentUser) {
              quarantinePendingWrite(key, globalCurrentUser.id, errorMessage);
            } else {
              recordFailure(errorMessage, errorKind);
            }
          }
        });
      }

      if (!tasks.length) break;
      await runWithConcurrency(tasks, MAX_CONCURRENT_WRITES);
    }
    if (generation !== sessionGeneration) return false;
    globalPendingWriteCount = pendingWrites.size;
    globalSyncError = failure || null;
    globalSyncErrorKind = failure ? (failureKind ?? 'retryable') : null;
    updateStoreSnapshot();
    return pendingWrites.size === 0;
  })().finally(() => {
    if (generation === sessionGeneration) activeWritePromise = null;
  });
  return activeWritePromise;
}

function queueCloudWrite(
  key: string,
  write: CloudWrite,
  meta?: { log?: HabitLog; userId?: string }
) {
  lastLocalMutationTime = Date.now();
  localRevision++;
  pendingWrites.set(key, {
    run: write,
    log: meta?.log,
    userId: meta?.userId ?? globalCurrentUser?.id,
  });
  if (globalCurrentUser) schedulePersistPendingKeys(globalCurrentUser.id);
  if (!globalIsOnline) {
    globalPendingWriteCount = pendingWrites.size;
    return;
  }
  queueMicrotask(() => {
    void flushPendingWrites();
  });
}

export const SIGN_OUT_STORAGE_KEY = 'zenith_auth_sign_out_at';

const signOutListeners = new Set<() => void>();

function notifySignOutListeners() {
  if (!globalCurrentUser) return;
  for (const listener of Array.from(signOutListeners)) {
    listener();
  }
}

let broadcastChannel: BroadcastChannel | null = null;
if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
  try {
    broadcastChannel = new BroadcastChannel('zenith_cross_tab_sync');
    broadcastChannel.onmessage = (event) => {
      if (event.data?.type === 'SIGNED_OUT') {
        notifySignOutListeners();
        return;
      }

      if (
        !globalCurrentUser ||
        event.data?.userId !== globalCurrentUser.id ||
        pendingWrites.size ||
        !isUnlocked()
      ) {
        return;
      }

      if (event.data?.type === 'SYNC_STATE') {
        localRevision++;
        if (Array.isArray(event.data.habits)) {
          globalHabits = event.data.habits;
        }
        if (event.data.logs) {
          globalLogs = event.data.logs;
          bumpAllHabitLogVersions();
        }
        if (event.data.dayNotes) {
          globalDayNotes = event.data.dayNotes;
        }
        if (Array.isArray(event.data.pausePeriods)) {
          globalPausePeriods = sanitizePausePeriods(event.data.pausePeriods);
        }
        updateStoreSnapshot();
      } else if (event.data?.type === 'SYNC_DELTA') {
        const incomingLogs = event.data.logs;
        const deletedKeys: string[] = Array.isArray(event.data.deletedLogKeys)
          ? event.data.deletedLogKeys
          : [];
        const hasIncomingLogs =
          incomingLogs && typeof incomingLogs === 'object' && Object.keys(incomingLogs).length > 0;
        if (hasIncomingLogs || deletedKeys.length > 0) {
          localRevision++;
          const nextLogs: Record<string, HabitLog> = { ...globalLogs };
          const affectedHabitIds = new Set<string>();
          if (hasIncomingLogs) {
            for (const [key, log] of Object.entries(incomingLogs)) {
              const typedLog = log as HabitLog;
              nextLogs[key] = typedLog;
              if (typedLog?.habit_id) affectedHabitIds.add(typedLog.habit_id);
            }
          }
          for (const key of deletedKeys) {
            const existingHabitId = nextLogs[key]?.habit_id;
            if (existingHabitId) {
              affectedHabitIds.add(existingHabitId);
            } else {
              const sepIdx = key.lastIndexOf('_');
              if (sepIdx > 0) affectedHabitIds.add(key.slice(0, sepIdx));
            }
            delete nextLogs[key];
          }
          globalLogs = nextLogs;
          bumpHabitLogVersions(affectedHabitIds);
          const nextWatermark = normalizeValidWatermark(event.data.watermark);
          if (nextWatermark) {
            globalLogsWatermark = nextWatermark;
          }
          updateStoreSnapshot();
        }
      }
    };
  } catch {}
}

function broadcastLocalUpdate() {
  if (broadcastChannel && globalCurrentUser) {
    try {
      broadcastChannel.postMessage({
        type: 'SYNC_STATE',
        userId: globalCurrentUser.id,
        habits: globalHabits,
        logs: globalLogs,
        dayNotes: globalDayNotes,
        pausePeriods: globalPausePeriods,
      });
    } catch {}
  }
}

function broadcastLogDelta(
  deltaLogs: Record<string, HabitLog>,
  deletedLogKeys?: string[],
  watermark?: string | null
) {
  if (broadcastChannel && globalCurrentUser) {
    try {
      broadcastChannel.postMessage({
        type: 'SYNC_DELTA',
        userId: globalCurrentUser.id,
        logs: deltaLogs,
        ...(deletedLogKeys && deletedLogKeys.length > 0 ? { deletedLogKeys } : {}),
        ...(watermark ? { watermark } : {}),
      });
    } catch {}
  }
}

export function broadcastSignOut(userId?: string): void {
  const timestamp = Date.now();
  const resolvedUserId = userId ?? globalCurrentUser?.id;
  if (broadcastChannel) {
    try {
      broadcastChannel.postMessage({
        type: 'SIGNED_OUT',
        userId: resolvedUserId,
        timestamp,
      });
    } catch {}
  }
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(SIGN_OUT_STORAGE_KEY, `${timestamp}:${generateId()}`);
    } catch {}
  }
}

export function subscribeToSignOut(listener: () => void): () => void {
  signOutListeners.add(listener);
  let handleStorage: ((event: StorageEvent) => void) | null = null;
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    handleStorage = (event: StorageEvent) => {
      if (event.key !== SIGN_OUT_STORAGE_KEY || !event.newValue) return;
      if (!globalCurrentUser) return;
      listener();
    };
    try {
      window.addEventListener('storage', handleStorage);
    } catch {
      handleStorage = null;
    }
  }
  return () => {
    signOutListeners.delete(listener);
    if (
      handleStorage &&
      typeof window !== 'undefined' &&
      typeof window.removeEventListener === 'function'
    ) {
      try {
        window.removeEventListener('storage', handleStorage);
      } catch {}
    }
  };
}

let hasRegisteredLifecycleFlush = false;

export function flushPendingLocalPersistence() {
  flushScheduledPersistLocalData();
  flushPendingKeysPersistence();
}

function ensurePersistenceLifecycleListeners() {
  if (typeof window === 'undefined' || hasRegisteredLifecycleFlush) return;
  if (typeof window.addEventListener !== 'function') return;
  hasRegisteredLifecycleFlush = true;

  window.addEventListener('pagehide', flushPendingLocalPersistence);
  window.addEventListener('beforeunload', flushPendingLocalPersistence);
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        flushPendingLocalPersistence();
      }
    });
  }
}

ensurePersistenceLifecycleListeners();
export function clearLocalUserData() {
  const prevUserId = globalCurrentUser?.id;
  const shouldPurgeVaultCache = Boolean(
    prevUserId && globalIsCloudReady && pendingWrites.size === 0
  );

  if (shouldPurgeVaultCache) {
    cancelScheduledPersistLocalData();
    cancelScheduledPendingKeysPersist();
  } else {
    flushPendingLocalPersistence();
  }

  sessionGeneration++;
  activeSyncPromise = null;
  activeHistoryPromise = null;
  activeWritePromise = null;
  globalIsCloudReady = true;
  globalIsSyncing = false;
  globalIsHistoryLoaded = false;
  globalIsLoadingHistory = false;
  globalHistoryError = null;
  globalLogsWatermark = null;
  globalWindowStartDate = null;
  globalSyncError = null;
  globalSyncErrorKind = null;
  globalPendingWriteCount = 0;
  globalQuarantinedWrites = EMPTY_QUARANTINED_WRITES;
  globalHydratedLoadError = null;
  globalHabits = [];
  globalLogs = {};
  globalHabitLogVersions = {};
  globalDayNotes = {};
  globalPausePeriods = INITIAL_PAUSE_PERIODS;
  globalCurrentUser = null;
  globalLastAccountActiveAt = null;
  lastLocalMutationTime = 0;
  pendingWrites.clear();
  pendingReorderedHabitIds.clear();
  isStorageLoaded = false;
  isInitialSyncDone = false;
  if (typeof window !== 'undefined') {
    if (prevUserId) {
      void clearAppShellCache();
    }
    try {
      localStorage.removeItem(LAST_USER_KEY);
      if (shouldPurgeVaultCache && prevUserId) {
        const keysToPurge = [
          getHabitsStorageKey(prevUserId),
          getLogsStorageKey(prevUserId),
          getLogsWatermarkStorageKey(prevUserId),
          getHistoryLoadedStorageKey(prevUserId),
          getDayNotesStorageKey(prevUserId),
          getDayNotesMetaStorageKey(prevUserId),
          getPausePeriodsStorageKey(prevUserId),
          getQuarantinedWritesStorageKey(prevUserId),
          `zenith_projects_v1_${prevUserId}`,
          `zenith_last_visit_at_${prevUserId}`,
          `zenith_last_ack_absence_at_${prevUserId}`,
          `zenith_pending_keys_${prevUserId}`,
          'zenith_player_level',
          'zenith_last_celebrated_date',
        ];
        for (const key of keysToPurge) {
          localStorage.removeItem(key);
        }
      }
    } catch {}
  }
  updateStoreSnapshot();
}

export function setCurrentUser(user: StoreUser | null) {
  if (globalCurrentUser?.id !== user?.id) clearLocalUserData();
  if (!isSameStoreUser(globalCurrentUser, user)) {
    globalCurrentUser = user;
  }
  if (user && typeof window !== 'undefined') {
    try {
      localStorage.setItem(LAST_USER_KEY, user.id);
    } catch {}
  }
  updateStoreSnapshot();
}

export function loadLocalDataFromStorage(userId?: string): {
  habits: Habit[];
  logs: Record<string, HabitLog>;
  dayNotes: Record<string, string>;
  pausePeriods: PausePeriod[];
} {
  const uid = globalCurrentUser?.id;
  if (!isUnlocked() || !uid || (userId && userId !== uid)) {
    return { habits: [], logs: {}, dayNotes: {}, pausePeriods: [] };
  }
  const { habits, logs, dayNotes, pausePeriods } = loadLocalData(uid);
  globalHabits = habits;
  globalLogs = logs;
  globalDayNotes = dayNotes;
  globalPausePeriods = pausePeriods.length > 0 ? pausePeriods : INITIAL_PAUSE_PERIODS;
  bumpAllHabitLogVersions();
  try {
    globalLogsWatermark = normalizeValidWatermark(
      localStorage.getItem(getLogsWatermarkStorageKey(uid))
    );
    globalIsHistoryLoaded = localStorage.getItem(getHistoryLoadedStorageKey(uid)) === 'true';
  } catch {
    globalLogsWatermark = null;
    globalIsHistoryLoaded = false;
  }
  isStorageLoaded = true;
  globalQuarantinedWrites = loadQuarantinedWrites(uid);
  rehydratePendingWrites(uid);
  updateStoreSnapshot();
  return { habits, logs, dayNotes, pausePeriods };
}

/**
 * Synchronously seeds the client-side store from SSR initialData before the
 * first client render. Does not read localStorage so the initial client DOM
 * matches the server-rendered HTML without hydration mismatches.
 */
export function hydrateHabitStore(data: InitialHabitStoreData): void {
  if (typeof window === 'undefined') return;
  if (globalCurrentUser?.id && globalCurrentUser.id !== data.user.id) {
    cancelScheduledPendingKeysPersist();
    sessionGeneration++;
    activeSyncPromise = null;
    activeHistoryPromise = null;
    activeWritePromise = null;
    pendingWrites.clear();
    globalPendingWriteCount = 0;
    globalQuarantinedWrites = EMPTY_QUARANTINED_WRITES;
  }
  const loadError = data.loadError ?? null;
  globalHydratedLoadError = loadError;
  globalCurrentUser = data.user;
  globalHabits = data.habits;
  globalLogs = data.logs;
  globalHabitLogVersions = {};
  globalDayNotes = data.dayNotes;
  const sanitizedPauses = data.pausePeriods ? sanitizePausePeriods(data.pausePeriods) : [];
  globalPausePeriods = sanitizedPauses.length > 0 ? sanitizedPauses : INITIAL_PAUSE_PERIODS;
  globalLastAccountActiveAt = data.lastActiveAt;
  globalLogsWatermark = loadError ? null : normalizeValidWatermark(data.syncedAt);
  globalWindowStartDate = loadError ? null : (data.windowStartDate ?? null);
  globalIsHistoryLoaded = false;
  globalIsLoadingHistory = false;
  globalHistoryError = null;
  globalIsCloudReady = data.isConfigured;
  globalIsSyncing = false;
  globalSyncError = loadError;
  globalSyncErrorKind = loadError ? classifySyncError({ error: loadError }) : null;
  isStorageLoaded = true;
  isInitialSyncDone = !loadError;
  if (!loadError) {
    lastSuccessfulSyncTime = Date.now();
  }
  storeSnapshot = {
    habits: globalHabits,
    activeHabits: getActiveHabits(globalHabits),
    archivedHabits: getArchivedHabits(globalHabits),
    logs: globalLogs,
    habitLogVersions: globalHabitLogVersions,
    dayNotes: globalDayNotes,
    pausePeriods: globalPausePeriods,
    currentUser: globalCurrentUser,
    lastAccountActiveAt: globalLastAccountActiveAt,
    isLoading: false,
    isInitialSyncDone,
    isSyncing: false,
    isHistoryLoaded: globalIsHistoryLoaded,
    isLoadingHistory: globalIsLoadingHistory,
    historyError: globalHistoryError,
    syncError: globalSyncError,
    syncErrorKind: globalSyncErrorKind,
    isCloudReady: globalIsCloudReady,
    isOnline: globalIsOnline,
    pendingWriteCount: globalPendingWriteCount,
    quarantinedWrites: globalQuarantinedWrites,
  };
}

/**
 * Reconciles hydrated SSR state with localStorage after mount.
 * When the SSR payload had a loadError, skips overwriting localStorage, restores
 * cached local data (including watermark, history flag, and pending offline writes),
 * preserves syncError, and triggers a recovery sync attempt.
 * Otherwise, if unsynced offline mutations exist under `zenith_pending_keys_<userId>`,
 * preserves those local edits, rehydrates pendingWrites, and flushes them
 * before accepting server state; if none exist, persists fresh SSR data locally
 * without firing a redundant getHabitsAndLogsAction call.
 */
export function reconcileHydratedLocalData(userId: string): boolean {
  if (typeof window === 'undefined' || !userId || globalCurrentUser?.id !== userId) {
    return false;
  }

  flushPendingKeysPersistence();
  globalQuarantinedWrites = loadQuarantinedWrites(userId);
  const navigatorOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
  if (navigatorOffline) {
    globalIsOnline = false;
  }

  if (globalHydratedLoadError) {
    try {
      localStorage.setItem(LAST_USER_KEY, userId);
    } catch {}
    loadLocalDataFromStorage(userId);
    void executeCloudSync(true);
    return true;
  }

  let pendingKeys: string[] = [];
  try {
    const raw = localStorage.getItem(`zenith_pending_keys_${userId}`);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        pendingKeys = parsed.filter((k): k is string => typeof k === 'string' && k.length > 0);
      }
    }
  } catch {
    pendingKeys = [];
  }

  if (navigatorOffline) {
    try {
      if (localStorage.getItem(getHabitsStorageKey(userId)) !== null) {
        const localData = loadLocalData(userId);
        globalHabits = localData.habits;
        globalLogs = localData.logs;
        globalDayNotes = localData.dayNotes;
      }
    } catch {}
    rehydratePendingWrites(userId);
    globalPendingWriteCount = pendingWrites.size;
    updateStoreSnapshot();
    return pendingKeys.length > 0;
  }

  if (pendingKeys.length > 0) {
    const localData = loadLocalData(userId);
    let mergedHabits = [...globalHabits];
    const mergedLogs = { ...globalLogs };
    const mergedNotes = { ...globalDayNotes };

    if (globalWindowStartDate) {
      const activeHabitIds = new Set(mergedHabits.map((h) => h.id));
      for (const [key, log] of Object.entries(localData.logs)) {
        if (
          activeHabitIds.has(log.habit_id) &&
          log.date < globalWindowStartDate &&
          !(key in mergedLogs)
        ) {
          mergedLogs[key] = log;
        }
      }
      try {
        if (localStorage.getItem(getHistoryLoadedStorageKey(userId)) === 'true') {
          globalIsHistoryLoaded = true;
        }
      } catch {}
    }

    for (const key of pendingKeys) {
      if (key.startsWith('log:')) {
        const logKey = key.slice(4);
        if (localData.logs[logKey]) {
          mergedLogs[logKey] = localData.logs[logKey];
        }
      } else if (key.startsWith('habit:')) {
        const habitId = key.slice(6);
        const localHabit = localData.habits.find((h) => h.id === habitId);
        if (localHabit) {
          const idx = mergedHabits.findIndex((h) => h.id === habitId);
          if (idx >= 0) mergedHabits[idx] = localHabit;
          else mergedHabits.push(localHabit);
        } else {
          mergedHabits = mergedHabits.filter((h) => h.id !== habitId);
          for (const lk of Object.keys(mergedLogs)) {
            if (mergedLogs[lk]?.habit_id === habitId) delete mergedLogs[lk];
          }
        }
      } else if (key.startsWith('note:')) {
        const dateStr = key.slice(5);
        const localContent = localData.dayNotes[dateStr];
        if (localContent && localContent.trim()) {
          mergedNotes[dateStr] = localContent;
        } else {
          delete mergedNotes[dateStr];
        }
      } else if (key === 'order') {
        const localOrder = new Map(localData.habits.map((h) => [h.id, h.order]));
        mergedHabits = mergedHabits.map((h) => {
          const ord = localOrder.get(h.id);
          return ord === undefined ? h : { ...h, order: ord };
        });
      } else if (key === 'pause_periods') {
        globalPausePeriods =
          localData.pausePeriods.length > 0 ? localData.pausePeriods : INITIAL_PAUSE_PERIODS;
      }
    }

    if (globalIsCloudReady && globalWindowStartDate) {
      let cachedHistoryLoaded = false;
      try {
        cachedHistoryLoaded = localStorage.getItem(getHistoryLoadedStorageKey(userId)) === 'true';
      } catch {}
      if (cachedHistoryLoaded) {
        const activeHabitIds = new Set(mergedHabits.map((h) => h.id));
        for (const [key, log] of Object.entries(localData.logs)) {
          if (
            activeHabitIds.has(log.habit_id) &&
            log.date < globalWindowStartDate &&
            !(key in mergedLogs)
          ) {
            mergedLogs[key] = log;
          }
        }
        globalIsHistoryLoaded = true;
      }
    }

    globalHabits = mergedHabits;
    globalLogs = mergedLogs;
    globalDayNotes = mergedNotes;
    bumpAllHabitLogVersions();
    rehydratePendingWrites(userId);
    updateStoreSnapshot();
    void executeCloudSync(true);
    return true;
  }

  try {
    localStorage.setItem(LAST_USER_KEY, userId);
    if (globalIsCloudReady) {
      const cachedHistoryLoaded =
        localStorage.getItem(getHistoryLoadedStorageKey(userId)) === 'true';
      if (globalWindowStartDate) {
        const localData = loadLocalData(userId);
        const activeHabitIds = new Set(globalHabits.map((h) => h.id));
        let restoredOlder = false;
        const restoredHabitIds = new Set<string>();
        const mergedLogs: Record<string, HabitLog> = { ...globalLogs };
        for (const [key, log] of Object.entries(localData.logs)) {
          if (
            activeHabitIds.has(log.habit_id) &&
            log.date < globalWindowStartDate &&
            !(key in mergedLogs)
          ) {
            mergedLogs[key] = log;
            restoredHabitIds.add(log.habit_id);
            restoredOlder = true;
          }
        }
        if (cachedHistoryLoaded) {
          globalIsHistoryLoaded = true;
        }
        if (restoredOlder) {
          globalLogs = mergedLogs;
          bumpHabitLogVersions(restoredHabitIds);
        }
        if (cachedHistoryLoaded || restoredOlder) {
          updateStoreSnapshot();
        }
      }
      localStorage.setItem(`${INITIALIZED_KEY}_${userId}`, 'true');
      if (globalLogsWatermark) {
        localStorage.setItem(getLogsWatermarkStorageKey(userId), globalLogsWatermark);
      }
      persistLocalData(globalHabits, globalLogs, userId);
      globalDayNotes = persistDayNotes(globalDayNotes, userId);
      persistPausePeriods(globalPausePeriods, userId);
    }
  } catch {}
  if (globalQuarantinedWrites.length > 0) {
    updateStoreSnapshot();
  }
  return false;
}

let activeSyncPromise: Promise<void> | null = null;
let activeHistoryPromise: Promise<void> | null = null;

const HISTORY_LOAD_ERROR_MESSAGE =
  "Couldn't load older habit history. Showing the last 60 days for now.";
const HISTORY_UNCONFIGURED_ERROR_MESSAGE =
  'Cloud history is currently unavailable. Showing the last 60 days for now.';

async function executeHistoricalLogLoad(): Promise<void> {
  const user = globalCurrentUser;
  if (!isUnlocked() || !user || !globalIsCloudReady) return;
  if (globalIsHistoryLoaded) return;
  if (activeHistoryPromise) return activeHistoryPromise;

  const generation = sessionGeneration;
  activeHistoryPromise = (async () => {
    globalIsLoadingHistory = true;
    globalHistoryError = null;
    updateStoreSnapshot();
    try {
      const res = await getHistoricalHabitLogsAction(user.id, globalWindowStartDate ?? undefined);
      if (generation !== sessionGeneration || !isUnlocked()) return;
      if (!res.isConfigured) {
        globalHistoryError = HISTORY_UNCONFIGURED_ERROR_MESSAGE;
        return;
      }
      if (!res.success) {
        if (isAuthError(res.error)) {
          globalSyncError = res.error ?? 'Unauthorized: Valid session required.';
        }
        globalHistoryError = HISTORY_LOAD_ERROR_MESSAGE;
        return;
      }

      const activeHabitIds = new Set(globalHabits.map((h) => h.id));
      const incomingLogs = res.logs || {};
      const deltaLogs: Record<string, HabitLog> = {};
      for (const [key, log] of Object.entries(incomingLogs)) {
        if (activeHabitIds.size > 0 && !activeHabitIds.has(log.habit_id)) continue;
        if (pendingWrites.has(`log:${key}`)) continue;
        const existing = globalLogs[key];
        if (
          !existing ||
          (!areLogRecordsEqual(existing, log) && log.updated_at >= existing.updated_at)
        ) {
          deltaLogs[key] = log;
        }
      }

      globalHistoryError = null;
      globalIsHistoryLoaded = true;
      try {
        localStorage.setItem(getHistoryLoadedStorageKey(user.id), 'true');
      } catch {}

      if (Object.keys(deltaLogs).length > 0) {
        globalLogs = { ...globalLogs, ...deltaLogs };
        bumpHabitLogVersions(Object.values(deltaLogs).map((log) => log.habit_id));
        schedulePersistLocalData(globalHabits, globalLogs, user.id);
        broadcastLogDelta(deltaLogs);
      }
    } catch {
      if (generation === sessionGeneration && isUnlocked()) {
        globalHistoryError = HISTORY_LOAD_ERROR_MESSAGE;
      }
    } finally {
      if (generation === sessionGeneration) {
        globalIsLoadingHistory = false;
        updateStoreSnapshot();
      }
    }
  })().finally(() => {
    if (generation === sessionGeneration) activeHistoryPromise = null;
  });

  return activeHistoryPromise;
}

async function executeCloudSync(
  isBackground = false,
  ignoreMutationCooldown = false
): Promise<void> {
  const user = globalCurrentUser;
  if (!isUnlocked() || !user) return;
  if (!globalIsOnline) return;
  if (activeSyncPromise) return activeSyncPromise;
  if (isBackground && !ignoreMutationCooldown && Date.now() - lastLocalMutationTime < 3500) return;

  const generation = sessionGeneration;
  activeSyncPromise = (async () => {
    if (!isBackground) {
      globalIsSyncing = true;
      updateStoreSnapshot();
    }
    try {
      rehydratePendingWrites(user.id);
      if (pendingWrites.size) {
        if (!(await flushPendingWrites())) return;
        flushPendingKeysPersistence();
      }
      if (generation !== sessionGeneration) return;
      const revision = localRevision;
      const validWatermark = normalizeValidWatermark(globalLogsWatermark);
      const res = await getHabitsAndLogsAction(
        user.id,
        validWatermark ? { sinceUpdatedAt: validWatermark } : undefined
      );
      if (
        generation !== sessionGeneration ||
        !isUnlocked() ||
        revision !== localRevision ||
        pendingWrites.size
      ) {
        return;
      }
      if (!res.success) {
        globalSyncError = res.error || 'Sync failed';
        globalSyncErrorKind = classifySyncError(res);
        return;
      }
      if (res.user?.id !== user.id) {
        globalSyncError = 'The signed-in account changed. Please sign in again.';
        globalSyncErrorKind = 'permanent';
        return;
      }

      globalIsCloudReady = res.isConfigured;
      globalSyncError = null;
      globalSyncErrorKind = null;
      globalHydratedLoadError = null;
      globalLastAccountActiveAt = res.lastActiveAt ?? null;
      if (!isSameStoreUser(globalCurrentUser, res.user)) {
        globalCurrentUser = res.user;
      }
      lastSuccessfulSyncTime = Date.now();
      if (!res.isConfigured) return;

      const serverHabits = res.habits || [];
      const serverLogs = res.logs || {};
      const serverNotes = pruneExpiredDayNotes(res.dayNotes || {}).dayNotes;
      const serverPausePeriods =
        res.pausePeriods !== undefined ? sanitizePausePeriods(res.pausePeriods) : null;
      const initializedKey = `${INITIALIZED_KEY}_${user.id}`;
      try {
        if (localStorage.getItem(initializedKey) !== 'true') {
          localStorage.setItem(initializedKey, 'true');
        }
      } catch {}

      const nextWatermark = normalizeValidWatermark(res.syncedAt ?? res.logsCursor);
      if (nextWatermark) {
        globalLogsWatermark = nextWatermark;
        try {
          localStorage.setItem(getLogsWatermarkStorageKey(user.id), nextWatermark);
        } catch {}
      }
      if (res.windowStartDate) {
        globalWindowStartDate = res.windowStartDate;
      }

      const activeHabitIds = new Set(serverHabits.map((h) => h.id));
      const habitsRemoved = globalHabits.some((h) => !activeHabitIds.has(h.id));
      const syncMode: 'window' | 'delta' =
        res.syncMode ?? (res.logsMode === 'delta' ? 'delta' : validWatermark ? 'delta' : 'window');

      const habitsChanged = JSON.stringify(serverHabits) !== JSON.stringify(globalHabits);
      const notesChanged = JSON.stringify(serverNotes) !== JSON.stringify(globalDayNotes);
      const pausePeriodsChanged =
        serverPausePeriods !== null &&
        JSON.stringify(serverPausePeriods) !== JSON.stringify(globalPausePeriods);
      const mergedLogs = mergeServerLogs(
        globalLogs,
        serverLogs,
        activeHabitIds,
        syncMode,
        res.windowStartDate,
        habitsRemoved
      );
      const logsChanged = mergedLogs.changed;

      if (notesChanged) globalDayNotes = persistDayNotes(serverNotes, user.id);
      if (pausePeriodsChanged && serverPausePeriods) {
        const persisted = persistPausePeriods(serverPausePeriods, user.id);
        globalPausePeriods = persisted.length > 0 ? persisted : INITIAL_PAUSE_PERIODS;
      }
      if (habitsChanged || logsChanged) {
        const previousLogs = globalLogs;
        if (habitsChanged) globalHabits = serverHabits;
        if (logsChanged) {
          globalLogs = mergedLogs.logs;
          if (syncMode === 'delta') {
            const affectedHabitIds = new Set<string>();
            for (const log of Object.values(mergedLogs.deltaLogs)) {
              affectedHabitIds.add(log.habit_id);
            }
            for (const key of mergedLogs.deletedKeys) {
              const prevHabitId = previousLogs[key]?.habit_id;
              if (prevHabitId) affectedHabitIds.add(prevHabitId);
            }
            bumpHabitLogVersions(affectedHabitIds);
          } else {
            bumpAllHabitLogVersions();
          }
        }
        schedulePersistLocalData(globalHabits, globalLogs, user.id);
      }
      if (habitsChanged || notesChanged || pausePeriodsChanged) {
        broadcastLocalUpdate();
      } else if (logsChanged) {
        broadcastLogDelta(mergedLogs.deltaLogs, mergedLogs.deletedKeys, globalLogsWatermark);
      }
    } catch (err: unknown) {
      if (generation !== sessionGeneration) return;
      const message = err instanceof Error ? err.message : 'Sync failed';
      globalSyncError = message;
      globalSyncErrorKind = classifySyncError({ error: message });
    } finally {
      if (generation === sessionGeneration) {
        isStorageLoaded = true;
        isInitialSyncDone = true;
        if (!isBackground) globalIsSyncing = false;
        updateStoreSnapshot();
      }
    }
  })().finally(() => {
    if (generation === sessionGeneration) activeSyncPromise = null;
  });
  return activeSyncPromise;
}

let hasStartedSyncLoop = false;
let lastSuccessfulSyncTime = 0;
let lastUserInteractionTime = Date.now();

export function initGlobalSyncCoordinator() {
  if (typeof window === 'undefined' || hasStartedSyncLoop) return;
  hasStartedSyncLoop = true;
  ensurePersistenceLifecycleListeners();

  if (typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean') {
    if (globalIsOnline !== navigator.onLine) {
      globalIsOnline = navigator.onLine;
      if (!globalIsOnline) {
        globalPendingWriteCount = pendingWrites.size;
      }
      updateStoreSnapshot();
    }
  }

  const handleOnline = () => {
    globalIsOnline = true;
    updateStoreSnapshot();
    const user = globalCurrentUser;
    if (!isUnlocked() || !user) return;
    rehydratePendingWrites(user.id);
    void (async () => {
      const flushed = await flushPendingWrites();
      if (flushed) {
        await executeCloudSync(false);
      }
    })();
  };

  const handleOffline = () => {
    globalIsOnline = false;
    globalPendingWriteCount = pendingWrites.size;
    updateStoreSnapshot();
  };

  if (typeof window.addEventListener === 'function') {
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
  }

  const recordInteraction = () => {
    const wasIdle = Date.now() - lastUserInteractionTime > 5 * 60 * 1000;
    lastUserInteractionTime = Date.now();

    if (wasIdle && globalIsOnline && Date.now() - lastSuccessfulSyncTime > 20000) {
      void executeCloudSync(true);
    }
  };

  if (typeof window.addEventListener === 'function') {
    window.addEventListener('mousemove', recordInteraction, { passive: true });
    window.addEventListener('keydown', recordInteraction, { passive: true });
    window.addEventListener('touchstart', recordInteraction, { passive: true });
    window.addEventListener('click', recordInteraction, { passive: true });
  }

  const syncInterval = setInterval(() => {
    if (!globalIsOnline) return;
    if (typeof document === 'undefined') return;
    if (document.visibilityState !== 'visible') return;
    if (Date.now() - lastUserInteractionTime > 5 * 60 * 1000) return;
    if (Date.now() - lastLocalMutationTime < 3500) return;

    void executeCloudSync(true);
  }, 60000);
  if (typeof syncInterval === 'object' && syncInterval !== null && 'unref' in syncInterval) {
    (syncInterval as { unref?: () => void }).unref?.();
  }

  const handleFocusOrVisibility = () => {
    recordInteraction();
    if (!globalIsOnline) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
      if (Date.now() - lastLocalMutationTime < 3500) return;
      if (Date.now() - lastSuccessfulSyncTime < 20000) return;
      void executeCloudSync(true);
    }
  };

  if (typeof window.addEventListener === 'function') {
    window.addEventListener('focus', handleFocusOrVisibility);
  }
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', handleFocusOrVisibility);
  }
}

function subscribe(listener: () => void) {
  listeners.push(listener);
  return () => {
    listeners = listeners.filter((l) => l !== listener);
  };
}

function getSnapshot() {
  return storeSnapshot;
}

function getServerSnapshot() {
  return INITIAL_STATE;
}

interface HabitLogMutationInput {
  habitId: string;
  dateStr: string;
  completed?: boolean;
  value?: number;
  status?: HabitLogStatus;
  note?: string | null;
}

function applyHabitLogMutations(
  entries: HabitLogMutationInput[],
  sessionId: string | undefined
): void {
  if (entries.length === 0) return;

  const now = new Date().toISOString();
  const todayStr = getTodayDateString();
  const habitsById = new Map<string, Habit>(globalHabits.map((h) => [h.id, h]));
  let nextLogs: Record<string, HabitLog> | null = null;
  const deltaLogs: Record<string, HabitLog> = {};

  for (const entry of entries) {
    const { habitId, dateStr, completed, value, status } = entry;
    const habit = habitsById.get(habitId);
    if (!habit) continue;
    if (status === 'skipped') {
      const createdDateStr = getHabitCreatedDateString(habit, todayStr);
      if (dateStr > todayStr || dateStr < createdDateStr) {
        continue;
      }
    }

    if (!nextLogs) {
      nextLogs = { ...globalLogs };
    }

    const key = `${habitId}_${dateStr}`;
    const currentLog = nextLogs[key];
    const isSkipped = status === 'skipped';
    const newCompleted = isSkipped ? false : (completed ?? !currentLog?.completed);
    const newStatus: HabitLogStatus = isSkipped
      ? 'skipped'
      : (status ?? (newCompleted ? 'completed' : 'incomplete'));
    const newValue = isSkipped ? 0 : (value ?? (newCompleted ? habit.target_value || 1 : 0));
    const hasNoteUpdate = 'note' in entry && entry.note !== undefined;
    const resolvedNote = hasNoteUpdate ? normalizeHabitLogNote(entry.note) : currentLog?.note;
    const updatedLog: HabitLog = {
      id: currentLog?.id || generateId(),
      habit_id: habitId,
      date: dateStr,
      completed: newCompleted,
      value: newValue,
      status: newStatus,
      ...(resolvedNote !== undefined ? { note: resolvedNote } : {}),
      created_at: currentLog?.created_at || now,
      updated_at: now,
    };

    nextLogs[key] = updatedLog;
    deltaLogs[key] = updatedLog;
  }

  if (!nextLogs) return;

  globalLogs = nextLogs;
  const deltaEntries = Object.entries(deltaLogs);
  if (deltaEntries.length > 0) {
    bumpHabitLogVersions(deltaEntries.map(([, log]) => log.habit_id));
    const writeUserId = sessionId ?? globalCurrentUser?.id;
    lastLocalMutationTime = Date.now();
    localRevision += deltaEntries.length;
    for (const [key, updatedLog] of deltaEntries) {
      pendingWrites.set(`log:${key}`, {
        run: () => saveHabitLogAction(updatedLog, sessionId),
        log: updatedLog,
        userId: writeUserId,
      });
    }
    if (globalCurrentUser) schedulePersistPendingKeys(globalCurrentUser.id);
    queueMicrotask(() => {
      void flushPendingWrites();
    });
  }
  schedulePersistLocalData(globalHabits, globalLogs, sessionId);
  updateStoreSnapshot();
  broadcastLogDelta(deltaLogs);
}

function applyHabitLogNoteMutation(
  habitId: string,
  dateStr: string,
  note: string | null,
  sessionId: string | undefined
): void {
  const habit = globalHabits.find((h) => h.id === habitId);
  if (!habit) return;

  const key = `${habitId}_${dateStr}`;
  const currentLog = globalLogs[key];
  const normalizedNote = normalizeHabitLogNote(note);

  if (!currentLog && normalizedNote === null) return;
  if (currentLog && (currentLog.note ?? null) === normalizedNote) return;

  const now = new Date().toISOString();
  const isDont = habit.nature === 'dont';
  const defaultCompleted = isDont;
  const defaultStatus: HabitLogStatus = isDont ? 'completed' : 'incomplete';

  const updatedLog: HabitLog = currentLog
    ? {
        ...currentLog,
        note: normalizedNote,
        updated_at: now,
      }
    : {
        id: generateId(),
        habit_id: habitId,
        date: dateStr,
        completed: defaultCompleted,
        value: 0,
        status: defaultStatus,
        note: normalizedNote,
        created_at: now,
        updated_at: now,
      };

  globalLogs = { ...globalLogs, [key]: updatedLog };
  bumpHabitLogVersions([habitId]);
  queueCloudWrite(`log:${key}`, () => saveHabitLogAction(updatedLog, sessionId), {
    log: updatedLog,
    userId: sessionId,
  });
  schedulePersistLocalData(globalHabits, globalLogs, sessionId);
  updateStoreSnapshot();
  broadcastLogDelta({ [key]: updatedLog });
}

export function shallowEqual<T>(a: T, b: T): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || a === null || typeof b !== 'object' || b === null) {
    return false;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
      return false;
    }
    for (let i = 0; i < a.length; i++) {
      if (!Object.is(a[i], b[i])) return false;
    }
    return true;
  }
  const keysA = Object.keys(a as Record<string, unknown>);
  const keysB = Object.keys(b as Record<string, unknown>);
  if (keysA.length !== keysB.length) return false;
  for (let i = 0; i < keysA.length; i++) {
    const key = keysA[i];
    if (
      !Object.prototype.hasOwnProperty.call(b, key) ||
      !Object.is((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key])
    ) {
      return false;
    }
  }
  return true;
}

export function syncWithCloud(isBackground = false): Promise<void> {
  return executeCloudSync(isBackground);
}

export function loadHistoricalLogs(): Promise<void> {
  return executeHistoricalLogLoad();
}

export function discardQuarantinedWrite(key: string): void {
  const userId = globalCurrentUser?.id;
  if (!userId || !isUnlocked()) return;
  const next = globalQuarantinedWrites.filter((item) => item.key !== key);
  globalQuarantinedWrites = next.length > 0 ? next : EMPTY_QUARANTINED_WRITES;
  persistQuarantinedWrites(userId, globalQuarantinedWrites);
  updateStoreSnapshot();
}

export function discardAllQuarantinedWrites(): void {
  const userId = globalCurrentUser?.id;
  if (!userId || !isUnlocked()) return;
  if (globalQuarantinedWrites.length === 0) return;
  globalQuarantinedWrites = EMPTY_QUARANTINED_WRITES;
  persistQuarantinedWrites(userId, globalQuarantinedWrites);
  updateStoreSnapshot();
}

export async function retryQuarantinedWrite(key: string): Promise<void> {
  const userId = globalCurrentUser?.id;
  if (!userId || !isUnlocked()) return;
  const next = globalQuarantinedWrites.filter((item) => item.key !== key);
  globalQuarantinedWrites = next.length > 0 ? next : EMPTY_QUARANTINED_WRITES;
  persistQuarantinedWrites(userId, globalQuarantinedWrites);

  const entry = buildPendingWriteEntry(key, userId);
  if (entry) {
    pendingWrites.set(key, entry);
    schedulePersistPendingKeys(userId);
    globalPendingWriteCount = pendingWrites.size;
  }
  updateStoreSnapshot();

  if (entry && globalIsOnline) {
    const flushed = await flushPendingWrites();
    if (flushed) {
      await executeCloudSync(false);
    }
  }
}

interface SelectorCache<T> {
  getClient: (
    state: HabitStoreState,
    selector: (state: HabitStoreState) => T,
    isEqual: (a: T, b: T) => boolean
  ) => T;
  getServer: (
    state: HabitStoreState,
    selector: (state: HabitStoreState) => T,
    isEqual: (a: T, b: T) => boolean
  ) => T;
}

function createSelectorCache<T>(): SelectorCache<T> {
  let hasClient = false;
  let lastClientState: HabitStoreState | undefined;
  let lastClientSelector: ((state: HabitStoreState) => T) | undefined;
  let lastClientIsEqual: ((a: T, b: T) => boolean) | undefined;
  let lastClientSelection: T;

  let hasServer = false;
  let lastServerState: HabitStoreState | undefined;
  let lastServerSelector: ((state: HabitStoreState) => T) | undefined;
  let lastServerIsEqual: ((a: T, b: T) => boolean) | undefined;
  let lastServerSelection: T;

  return {
    getClient(state, selector, isEqual) {
      if (
        hasClient &&
        lastClientState === state &&
        lastClientSelector === selector &&
        lastClientIsEqual === isEqual
      ) {
        return lastClientSelection;
      }
      const nextSelection = selector(state);
      if (hasClient && isEqual(lastClientSelection, nextSelection)) {
        lastClientState = state;
        lastClientSelector = selector;
        lastClientIsEqual = isEqual;
        return lastClientSelection;
      }
      hasClient = true;
      lastClientState = state;
      lastClientSelector = selector;
      lastClientIsEqual = isEqual;
      lastClientSelection = nextSelection;
      return nextSelection;
    },
    getServer(state, selector, isEqual) {
      if (
        hasServer &&
        lastServerState === state &&
        lastServerSelector === selector &&
        lastServerIsEqual === isEqual
      ) {
        return lastServerSelection;
      }
      const nextSelection = selector(state);
      if (hasServer && isEqual(lastServerSelection, nextSelection)) {
        lastServerState = state;
        lastServerSelector = selector;
        lastServerIsEqual = isEqual;
        return lastServerSelection;
      }
      hasServer = true;
      lastServerState = state;
      lastServerSelector = selector;
      lastServerIsEqual = isEqual;
      lastServerSelection = nextSelection;
      return nextSelection;
    },
  };
}

const selectorCacheMap = new WeakMap<object, SelectorCache<unknown>>();

export function useHabitStoreSelector<T>(
  selector: (state: HabitStoreState) => T,
  isEqual: (a: T, b: T) => boolean = Object.is,
  initialSnapshot?: HabitStoreState
): T {
  const cacheKey = useCallback(() => {}, []);
  const getCache = useCallback((): SelectorCache<T> => {
    let cache = selectorCacheMap.get(cacheKey) as SelectorCache<T> | undefined;
    if (!cache) {
      cache = createSelectorCache<T>();
      selectorCacheMap.set(cacheKey, cache as SelectorCache<unknown>);
    }
    return cache;
  }, [cacheKey]);

  const getSelectedSnapshot = useCallback(
    () => getCache().getClient(getSnapshot(), selector, isEqual),
    [getCache, selector, isEqual]
  );

  const getSelectedServerSnapshot = useCallback(
    () => getCache().getServer(initialSnapshot ?? getServerSnapshot(), selector, isEqual),
    [getCache, initialSnapshot, selector, isEqual]
  );

  const selected = useSyncExternalStore(subscribe, getSelectedSnapshot, getSelectedServerSnapshot);

  useEffect(() => {
    initGlobalSyncCoordinator();
  }, []);

  return selected;
}

export function useHabitStoreActions(sessionIdOverride?: string) {
  const sessionId = sessionIdOverride ?? storeSnapshot.currentUser?.id;
  const generation = sessionGeneration;
  const hasSession = useCallback(
    () => generation === sessionGeneration && Boolean(sessionId) && isUnlocked(),
    [generation, sessionId]
  );

  const persistHabitsAndLogs = useCallback(() => {
    schedulePersistLocalData(globalHabits, globalLogs, sessionId);
    updateStoreSnapshot();
    broadcastLocalUpdate();
  }, [sessionId]);

  const saveHabitLogsBatch = useCallback(
    async (entries: HabitLogMutationInput[]) => {
      if (!hasSession()) return;
      applyHabitLogMutations(entries, sessionId);
    },
    [hasSession, sessionId]
  );

  const toggleHabit = useCallback(
    (
      habitId: string,
      dateStr: string,
      completed?: boolean,
      value?: number,
      status?: HabitLogStatus
    ) => saveHabitLogsBatch([{ habitId, dateStr, completed, value, status }]),
    [saveHabitLogsBatch]
  );

  const saveHabitLogNote = useCallback(
    async (habitId: string, dateStr: string, note: string | null) => {
      if (!hasSession()) return;
      applyHabitLogNoteMutation(habitId, dateStr, note, sessionId);
    },
    [hasSession, sessionId]
  );

  const addHabit = useCallback(
    async (habitData: Omit<Habit, 'id' | 'created_at' | 'order' | 'archived'>) => {
      if (!hasSession()) return;
      const newHabit: Habit = {
        ...habitData,
        time_of_day: normalizeHabitTimeOfDay(habitData.time_of_day),
        id: generateId(),
        archived: false,
        order: globalHabits.reduce((max, habit) => Math.max(max, habit.order), -1) + 1,
        created_at: new Date().toISOString(),
      };
      globalHabits = [...globalHabits, newHabit];
      queueCloudWrite(`habit:${newHabit.id}`, () => saveHabitAction(newHabit, sessionId));
      persistHabitsAndLogs();
      return newHabit;
    },
    [hasSession, persistHabitsAndLogs, sessionId]
  );

  const updateHabit = useCallback(
    async (habitId: string, updates: Partial<Habit>) => {
      if (!hasSession()) return;
      const original = globalHabits.find((habit) => habit.id === habitId);
      if (!original) return;
      const updated = { ...original, ...updates, updated_at: new Date().toISOString() };
      globalHabits = globalHabits.map((habit) => (habit.id === habitId ? updated : habit));
      queueCloudWrite(`habit:${habitId}`, () => saveHabitAction(updated, sessionId));
      persistHabitsAndLogs();
    },
    [hasSession, persistHabitsAndLogs, sessionId]
  );

  const archiveHabit = useCallback(
    async (habitId: string) => {
      await updateHabit(habitId, { archived: true });
    },
    [updateHabit]
  );

  const restoreHabit = useCallback(
    async (habitId: string) => {
      await updateHabit(habitId, { archived: false });
    },
    [updateHabit]
  );

  const deleteHabit = useCallback(
    async (habitId: string) => {
      if (!hasSession()) return;
      globalHabits = globalHabits.filter((habit) => habit.id !== habitId);
      globalLogs = Object.fromEntries(
        Object.entries(globalLogs).filter(([, log]) => log.habit_id !== habitId)
      );
      if (habitId in globalHabitLogVersions) {
        const nextVersions = { ...globalHabitLogVersions };
        delete nextVersions[habitId];
        globalHabitLogVersions = nextVersions;
      }
      let removedPendingLogs = false;
      for (const key of pendingWrites.keys()) {
        if (key.startsWith(`log:${habitId}_`)) {
          pendingWrites.delete(key);
          removedPendingLogs = true;
        }
      }
      if (removedPendingLogs && sessionId) {
        schedulePersistPendingKeys(sessionId);
      }
      queueCloudWrite(`habit:${habitId}`, () => deleteHabitAction(habitId, sessionId));
      persistHabitsAndLogs();
    },
    [hasSession, persistHabitsAndLogs, sessionId]
  );

  const reorderHabits = useCallback(
    async (orderedHabits: Habit[]) => {
      if (!hasSession()) return;
      const order = new Map(orderedHabits.map((habit, index) => [habit.id, index]));
      const changedIds: string[] = [];
      globalHabits = globalHabits.map((habit) => {
        const index = order.get(habit.id);
        if (index === undefined || habit.order === index) return habit;
        changedIds.push(habit.id);
        return { ...habit, order: index };
      });
      if (changedIds.length === 0) return;
      for (const id of changedIds) {
        pendingReorderedHabitIds.add(id);
      }
      const changed = globalHabits.filter((habit) => pendingReorderedHabitIds.has(habit.id));
      queueCloudWrite('order', () => reorderHabitsAction(changed, sessionId));
      persistHabitsAndLogs();
    },
    [hasSession, persistHabitsAndLogs, sessionId]
  );

  const saveDayNote = useCallback(
    (dateStr: string, content: string) => {
      if (!hasSession()) return;
      const nextNotes = { ...globalDayNotes };
      if (!content.trim() || isPlannerNoteExpired(dateStr)) {
        delete nextNotes[dateStr];
      } else {
        nextNotes[dateStr] = content;
      }
      globalDayNotes = persistDayNotes(nextNotes, sessionId);
      queueCloudWrite(`note:${dateStr}`, () =>
        saveDayNoteAction(dateStr, nextNotes[dateStr] || '', sessionId)
      );
      updateStoreSnapshot();
      broadcastLocalUpdate();
    },
    [hasSession, sessionId]
  );

  const savePausePeriods = useCallback(
    (nextPeriods: PausePeriod[]) => {
      if (!hasSession()) return;
      const persisted = persistPausePeriods(nextPeriods, sessionId);
      globalPausePeriods = persisted.length > 0 ? persisted : INITIAL_PAUSE_PERIODS;
      queueCloudWrite('pause_periods', () => savePausePeriodsAction(persisted, sessionId));
      updateStoreSnapshot();
      broadcastLocalUpdate();
    },
    [hasSession, sessionId]
  );

  const resumeEarly = useCallback(
    (referenceDateStr: string = getTodayDateString()) => {
      if (!hasSession()) return;
      const nextPeriods = resumeEarlyFromPausePeriods(globalPausePeriods, referenceDateStr);
      savePausePeriods(nextPeriods);
    },
    [hasSession, savePausePeriods]
  );

  const applyImportedData = useCallback(
    (payload: {
      habits: Habit[];
      logs: HabitLog[];
      dayNotes?: Record<string, string>;
      pausePeriods?: PausePeriod[];
      duplicateMode: 'skip' | 'overwrite';
    }) => {
      if (!hasSession()) {
        return {
          habitsCreated: 0,
          habitsUpdated: 0,
          logsImported: 0,
          logsSkipped: 0,
          dayNotesImported: 0,
          pausePeriodsImported: 0,
        };
      }

      const habitMap = new Map(globalHabits.map((h) => [h.id, h]));
      let habitsCreated = 0;
      let habitsUpdated = 0;
      for (const habit of payload.habits) {
        if (habitMap.has(habit.id)) {
          if (payload.duplicateMode === 'skip') {
            continue;
          }
          habitsUpdated++;
        } else {
          habitsCreated++;
        }
        habitMap.set(habit.id, habit);
      }
      globalHabits = [...habitMap.values()];

      const nextLogs = { ...globalLogs };
      let logsImported = 0;
      let logsSkipped = 0;
      for (const log of payload.logs) {
        const key = `${log.habit_id}_${log.date}`;
        if (nextLogs[key] && payload.duplicateMode === 'skip') {
          logsSkipped++;
          continue;
        }
        nextLogs[key] = log;
        logsImported++;
      }
      globalLogs = nextLogs;
      if (logsImported > 0) {
        bumpAllHabitLogVersions();
      }

      let dayNotesImported = 0;
      if (payload.dayNotes && Object.keys(payload.dayNotes).length > 0) {
        const nextNotes = { ...globalDayNotes };
        for (const [dateStr, content] of Object.entries(payload.dayNotes)) {
          if (content.trim() && !isPlannerNoteExpired(dateStr)) {
            nextNotes[dateStr] = content;
            dayNotesImported++;
          }
        }
        globalDayNotes = persistDayNotes(nextNotes, sessionId);
      }

      let pausePeriodsImported = 0;
      if (Array.isArray(payload.pausePeriods) && payload.pausePeriods.length > 0) {
        const { merged, addedCount } = mergePausePeriods(
          globalPausePeriods,
          sanitizePausePeriods(payload.pausePeriods)
        );
        if (addedCount > 0) {
          const persisted = persistPausePeriods(merged, sessionId);
          globalPausePeriods = persisted.length > 0 ? persisted : INITIAL_PAUSE_PERIODS;
          pausePeriodsImported = addedCount;
        }
      }

      persistHabitsAndLogs();
      return {
        habitsCreated,
        habitsUpdated,
        logsImported,
        logsSkipped,
        dayNotesImported,
        pausePeriodsImported,
      };
    },
    [hasSession, persistHabitsAndLogs, sessionId]
  );

  return {
    toggleHabit,
    saveHabitLogsBatch,
    saveHabitLogNote,
    addHabit,
    updateHabit,
    archiveHabit,
    restoreHabit,
    deleteHabit,
    reorderHabits,
    saveDayNote,
    savePausePeriods,
    resumeEarly,
    applyImportedData,
  };
}

export function useHabitStore(initialSnapshot?: HabitStoreState) {
  const store = useSyncExternalStore(
    subscribe,
    getSnapshot,
    initialSnapshot ? () => initialSnapshot : getServerSnapshot
  );

  useEffect(() => {
    initGlobalSyncCoordinator();
  }, []);

  const actions = useHabitStoreActions(store.currentUser?.id);

  return {
    habits: store.activeHabits,
    archivedHabits: store.archivedHabits,
    allHabits: store.habits,
    logs: store.logs,
    habitLogVersions: store.habitLogVersions,
    dayNotes: store.dayNotes,
    pausePeriods: store.pausePeriods,
    currentUser: store.currentUser,
    lastAccountActiveAt: store.lastAccountActiveAt,
    isLoading: store.isLoading,
    isInitialSyncDone: store.isInitialSyncDone,
    isSyncing: store.isSyncing,
    isHistoryLoaded: store.isHistoryLoaded,
    isLoadingHistory: store.isLoadingHistory,
    historyError: store.historyError,
    syncError: store.syncError,
    syncErrorKind: store.syncErrorKind,
    isCloudReady: store.isCloudReady,
    isOnline: store.isOnline,
    pendingWriteCount: store.pendingWriteCount,
    quarantinedWrites: store.quarantinedWrites,
    ...actions,
    syncWithCloud,
    loadHistoricalLogs,
    setCurrentUser,
    retryQuarantinedWrite,
    discardQuarantinedWrite,
    discardAllQuarantinedWrites,
  };
}
