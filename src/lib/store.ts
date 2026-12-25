'use client';

import { useEffect, useCallback, useSyncExternalStore } from 'react';
import type { Habit, HabitLog } from './types';
import {
  getHabitsAndLogsAction,
  getHistoricalHabitLogsAction,
  saveHabitAction,
  deleteHabitAction,
  saveHabitLogAction,
  saveHabitLogsBatchAction,
  reorderHabitsAction,
  saveDayNoteAction,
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
  schedulePersistLocalData,
  flushScheduledPersistLocalData,
  cancelScheduledPersistLocalData,
  persistDayNotes,
  pruneExpiredDayNotes,
  loadLocalData,
} from './utils/storage';
import { isPlannerNoteExpired } from './utils/date';

export { generateId };

export interface StoreUser {
  id: string;
  username: string;
  email?: string;
  avatarUrl?: string | null;
  provider?: string;
}

export interface HabitStoreState {
  habits: Habit[];
  activeHabits: Habit[];
  logs: Record<string, HabitLog>;
  dayNotes: Record<string, string>;
  currentUser: StoreUser | null;
  lastAccountActiveAt: string | null;
  isLoading: boolean;
  isInitialSyncDone: boolean;
  isSyncing: boolean;
  isHistoryLoaded: boolean;
  isLoadingHistory: boolean;
  syncError: string | null;
  isCloudReady: boolean;
}

// Global in-memory state
let globalHabits: Habit[] = [];
let globalLogs: Record<string, HabitLog> = {};
let globalDayNotes: Record<string, string> = {};
let globalCurrentUser: StoreUser | null = null;
let globalLastAccountActiveAt: string | null = null;
let globalLogsWatermark: string | null = null;
let globalWindowStartDate: string | null = null;
let globalIsHistoryLoaded = false;
let globalIsLoadingHistory = false;
let globalIsCloudReady = true;
let globalIsSyncing = false;
let globalSyncError: string | null = null;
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
  return (
    a.id === b.id &&
    a.habit_id === b.habit_id &&
    a.date === b.date &&
    a.completed === b.completed &&
    a.value === b.value &&
    a.created_at === b.created_at &&
    a.updated_at === b.updated_at
  );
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

  if (mode === 'delta') {
    if (serverEntries.length === 0 && !habitsRemoved) {
      return { logs: currentLogs, changed: false, deltaLogs: {}, deletedKeys: [] };
    }

    const deltaLogs: Record<string, HabitLog> = {};
    for (const [key, log] of serverEntries) {
      if (!activeHabitIds.has(log.habit_id)) continue;
      if (!areLogRecordsEqual(currentLogs[key], log)) {
        deltaLogs[key] = log;
      }
    }

    const deletedKeys: string[] = [];
    if (habitsRemoved) {
      for (const [key, log] of Object.entries(currentLogs)) {
        if (!activeHabitIds.has(log.habit_id)) {
          deletedKeys.push(key);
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

  // Window mode: replace logs in [windowStartDate, ...] (or all logs if windowStartDate is omitted)
  // while preserving cached historical logs older than windowStartDate for active habits.
  const deltaLogs: Record<string, HabitLog> = {};
  for (const [key, log] of serverEntries) {
    if (!activeHabitIds.has(log.habit_id)) continue;
    if (!areLogRecordsEqual(currentLogs[key], log)) {
      deltaLogs[key] = log;
    }
  }

  const deletedKeys: string[] = [];
  for (const [key, log] of Object.entries(currentLogs)) {
    if (!activeHabitIds.has(log.habit_id)) {
      deletedKeys.push(key);
    } else if (!windowStartDate || log.date >= windowStartDate) {
      if (!(key in serverLogs)) {
        deletedKeys.push(key);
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
  habits: [],
  activeHabits: [],
  logs: {},
  dayNotes: {},
  currentUser: null,
  lastAccountActiveAt: null,
  isLoading: true,
  isInitialSyncDone: false,
  isSyncing: false,
  isHistoryLoaded: false,
  isLoadingHistory: false,
  syncError: null,
  isCloudReady: true,
};

let storeSnapshot: HabitStoreState = INITIAL_STATE;

function updateStoreSnapshot() {
  storeSnapshot = {
    habits: globalHabits,
    activeHabits: globalHabits.filter((h) => !h.archived).sort((a, b) => a.order - b.order),
    logs: globalLogs,
    dayNotes: globalDayNotes,
    currentUser: globalCurrentUser,
    lastAccountActiveAt: globalLastAccountActiveAt,
    isLoading: !isStorageLoaded,
    isInitialSyncDone,
    isSyncing: globalIsSyncing,
    isHistoryLoaded: globalIsHistoryLoaded,
    isLoadingHistory: globalIsLoadingHistory,
    syncError: globalSyncError,
    isCloudReady: globalIsCloudReady,
  };
  for (const listener of listeners) {
    listener();
  }
}

type CloudWrite = () => Promise<{ success: boolean; error?: string }>;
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

function isUnlocked() {
  return typeof window !== 'undefined' && !!globalCurrentUser;
}

function recordPendingKey(userId: string, key: string) {
  if (typeof window === 'undefined' || !userId) return;
  try {
    const raw = localStorage.getItem(`zenith_pending_keys_${userId}`);
    const set = new Set(raw ? JSON.parse(raw) : []);
    set.add(key);
    localStorage.setItem(`zenith_pending_keys_${userId}`, JSON.stringify([...set]));
  } catch {}
}

function removePendingKey(userId: string, key: string) {
  if (typeof window === 'undefined' || !userId) return;
  try {
    const raw = localStorage.getItem(`zenith_pending_keys_${userId}`);
    if (!raw) return;
    const set = new Set(JSON.parse(raw));
    set.delete(key);
    if (set.size > 0) {
      localStorage.setItem(`zenith_pending_keys_${userId}`, JSON.stringify([...set]));
    } else {
      localStorage.removeItem(`zenith_pending_keys_${userId}`);
    }
  } catch {}
}

function rehydratePendingWrites(userId: string) {
  if (typeof window === 'undefined' || !userId) return;
  try {
    const raw = localStorage.getItem(`zenith_pending_keys_${userId}`);
    if (!raw) return;
    const keys: string[] = JSON.parse(raw);
    for (const key of keys) {
      if (pendingWrites.has(key)) continue;
      if (key.startsWith('log:')) {
        const logKey = key.slice(4);
        const log = globalLogs[logKey];
        if (log) {
          pendingWrites.set(key, {
            run: () => saveHabitLogAction(log, userId),
            log,
            userId,
          });
        }
      } else if (key.startsWith('habit:')) {
        const habitId = key.slice(6);
        const habit = globalHabits.find((h) => h.id === habitId);
        if (habit) {
          pendingWrites.set(key, { run: () => saveHabitAction(habit, userId), userId });
        } else {
          pendingWrites.set(key, { run: () => deleteHabitAction(habitId, userId), userId });
        }
      } else if (key.startsWith('note:')) {
        const dateStr = key.slice(5);
        const content = globalDayNotes[dateStr] || '';
        pendingWrites.set(key, {
          run: () => saveDayNoteAction(dateStr, content, userId),
          userId,
        });
      } else if (key === 'order') {
        pendingWrites.set('order', {
          run: () => reorderHabitsAction(globalHabits, userId),
          userId,
        });
      }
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

  const generation = sessionGeneration;
  activeWritePromise = (async () => {
    let failure = '';
    const attempted = new Set<PendingWriteEntry>();
    while (generation === sessionGeneration && isUnlocked()) {
      const unattempted = [...pendingWrites.entries()].filter(([, entry]) => !attempted.has(entry));
      if (!unattempted.length) break;

      const unattemptedHabitIds = new Set(
        unattempted.filter(([key]) => key.startsWith('habit:')).map(([key]) => key.slice(6))
      );

      const readyLogEntries: Array<[string, PendingWriteEntry]> = [];
      const independentEntries: Array<[string, PendingWriteEntry]> = [];

      for (const item of unattempted) {
        const [key, entry] = item;
        if (key.startsWith('log:') && entry.log) {
          if (!unattemptedHabitIds.has(entry.log.habit_id)) {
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
          let result: { success: boolean; error?: string };
          try {
            result = await saveHabitLogsBatchAction(batchLogs, batchUserId);
          } catch {
            result = { success: false, error: 'Could not save changes. Sync to retry.' };
          }
          if (generation !== sessionGeneration) return;
          for (const [key, entry] of readyLogEntries) {
            if (pendingWrites.get(key) !== entry) continue;
            if (result.success) {
              pendingWrites.delete(key);
              if (globalCurrentUser) removePendingKey(globalCurrentUser.id, key);
            } else {
              failure = result.error || 'Could not save changes. Sync to retry.';
            }
          }
        });
      }

      for (const [key, entry] of independentEntries) {
        attempted.add(entry);
        tasks.push(async () => {
          let result: { success: boolean; error?: string };
          try {
            result = await entry.run();
          } catch {
            result = { success: false, error: 'Could not save changes. Sync to retry.' };
          }
          if (generation !== sessionGeneration) return;
          if (pendingWrites.get(key) !== entry) return;
          if (result.success) {
            pendingWrites.delete(key);
            if (key === 'order') pendingReorderedHabitIds.clear();
            if (globalCurrentUser) removePendingKey(globalCurrentUser.id, key);
          } else {
            failure = result.error || 'Could not save changes. Sync to retry.';
          }
        });
      }

      if (!tasks.length) break;
      await runWithConcurrency(tasks, MAX_CONCURRENT_WRITES);
    }
    if (generation !== sessionGeneration) return false;
    globalSyncError = failure || null;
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
  if (globalCurrentUser) recordPendingKey(globalCurrentUser.id, key);
  queueMicrotask(() => {
    void flushPendingWrites();
  });
}

let broadcastChannel: BroadcastChannel | null = null;
if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
  try {
    broadcastChannel = new BroadcastChannel('zenith_cross_tab_sync');
    broadcastChannel.onmessage = (event) => {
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
        }
        if (event.data.dayNotes) {
          globalDayNotes = event.data.dayNotes;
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
          if (hasIncomingLogs) {
            for (const [key, log] of Object.entries(incomingLogs)) {
              nextLogs[key] = log as HabitLog;
            }
          }
          for (const key of deletedKeys) {
            delete nextLogs[key];
          }
          globalLogs = nextLogs;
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

let hasRegisteredLifecycleFlush = false;

export function flushPendingLocalPersistence() {
  flushScheduledPersistLocalData();
  if (globalCurrentUser && pendingWrites.size > 0 && typeof window !== 'undefined') {
    try {
      localStorage.setItem(
        `zenith_pending_keys_${globalCurrentUser.id}`,
        JSON.stringify([...pendingWrites.keys()])
      );
    } catch {}
  }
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
  globalLogsWatermark = null;
  globalWindowStartDate = null;
  globalSyncError = null;
  globalHabits = [];
  globalLogs = {};
  globalDayNotes = {};
  globalCurrentUser = null;
  globalLastAccountActiveAt = null;
  lastLocalMutationTime = 0;
  pendingWrites.clear();
  pendingReorderedHabitIds.clear();
  isStorageLoaded = false;
  isInitialSyncDone = false;
  if (typeof window !== 'undefined') {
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
          `zenith_projects_v1_${prevUserId}`,
          `zenith_last_visit_at_${prevUserId}`,
          `zenith_last_ack_absence_at_${prevUserId}`,
          `zenith_pending_keys_${prevUserId}`,
          'zenith_player_level',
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
  globalCurrentUser = user;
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
} {
  const uid = globalCurrentUser?.id;
  if (!isUnlocked() || !uid || (userId && userId !== uid)) {
    return { habits: [], logs: {}, dayNotes: {} };
  }
  const { habits, logs, dayNotes } = loadLocalData(uid);
  globalHabits = habits;
  globalLogs = logs;
  globalDayNotes = dayNotes;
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
  rehydratePendingWrites(uid);
  updateStoreSnapshot();
  return { habits, logs, dayNotes };
}

let activeSyncPromise: Promise<void> | null = null;
let activeHistoryPromise: Promise<void> | null = null;

async function executeHistoricalLogLoad(): Promise<void> {
  const user = globalCurrentUser;
  if (!isUnlocked() || !user || !globalIsCloudReady) return;
  if (globalIsHistoryLoaded) return;
  if (activeHistoryPromise) return activeHistoryPromise;

  const generation = sessionGeneration;
  activeHistoryPromise = (async () => {
    globalIsLoadingHistory = true;
    updateStoreSnapshot();
    try {
      const res = await getHistoricalHabitLogsAction(user.id, globalWindowStartDate ?? undefined);
      if (generation !== sessionGeneration || !isUnlocked()) return;
      if (!res.success || !res.isConfigured) return;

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

      globalIsHistoryLoaded = true;
      try {
        localStorage.setItem(getHistoryLoadedStorageKey(user.id), 'true');
      } catch {}

      if (Object.keys(deltaLogs).length > 0) {
        globalLogs = { ...globalLogs, ...deltaLogs };
        schedulePersistLocalData(globalHabits, globalLogs, user.id);
        broadcastLogDelta(deltaLogs);
      }
    } catch {
      // Leave globalIsHistoryLoaded false so subsequent attempts can retry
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

async function executeCloudSync(isBackground = false): Promise<void> {
  const user = globalCurrentUser;
  if (!isUnlocked() || !user) return;
  if (activeSyncPromise) return activeSyncPromise;
  if (isBackground && Date.now() - lastLocalMutationTime < 3500) return;

  const generation = sessionGeneration;
  activeSyncPromise = (async () => {
    if (!isBackground) {
      globalIsSyncing = true;
      updateStoreSnapshot();
    }
    try {
      rehydratePendingWrites(user.id);
      if (pendingWrites.size && !(await flushPendingWrites())) return;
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
        return;
      }
      if (res.user?.id !== user.id) {
        globalSyncError = 'The signed-in account changed. Please sign in again.';
        return;
      }

      globalIsCloudReady = res.isConfigured;
      globalSyncError = null;
      globalLastAccountActiveAt = res.lastActiveAt ?? null;
      globalCurrentUser = res.user;
      lastSuccessfulSyncTime = Date.now();
      if (!res.isConfigured) return;

      const serverHabits = res.habits || [];
      const serverLogs = res.logs || {};
      const serverNotes = pruneExpiredDayNotes(res.dayNotes || {}).dayNotes;
      const initializedKey = `${INITIALIZED_KEY}_${user.id}`;
      localStorage.setItem(initializedKey, 'true');

      const nextWatermark = normalizeValidWatermark(res.syncedAt);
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
      const syncMode: 'window' | 'delta' = res.syncMode ?? (validWatermark ? 'delta' : 'window');

      const habitsChanged = JSON.stringify(serverHabits) !== JSON.stringify(globalHabits);
      const notesChanged = JSON.stringify(serverNotes) !== JSON.stringify(globalDayNotes);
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
      if (habitsChanged || logsChanged) {
        globalHabits = serverHabits;
        globalLogs = mergedLogs.logs;
        schedulePersistLocalData(globalHabits, globalLogs, user.id);
      }
      if (habitsChanged || notesChanged) {
        broadcastLocalUpdate();
      } else if (logsChanged) {
        broadcastLogDelta(mergedLogs.deltaLogs, mergedLogs.deletedKeys, globalLogsWatermark);
      }
    } catch (err: unknown) {
      if (generation !== sessionGeneration) return;
      globalSyncError = err instanceof Error ? err.message : 'Sync failed';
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

function initGlobalSyncCoordinator() {
  if (typeof window === 'undefined' || hasStartedSyncLoop) return;
  hasStartedSyncLoop = true;
  ensurePersistenceLifecycleListeners();

  const recordInteraction = () => {
    const wasIdle = Date.now() - lastUserInteractionTime > 5 * 60 * 1000;
    lastUserInteractionTime = Date.now();

    if (wasIdle && Date.now() - lastSuccessfulSyncTime > 20000) {
      void executeCloudSync(true);
    }
  };

  window.addEventListener('mousemove', recordInteraction, { passive: true });
  window.addEventListener('keydown', recordInteraction, { passive: true });
  window.addEventListener('touchstart', recordInteraction, { passive: true });
  window.addEventListener('click', recordInteraction, { passive: true });

  setInterval(() => {
    if (typeof document === 'undefined') return;
    if (document.visibilityState !== 'visible') return;
    if (Date.now() - lastUserInteractionTime > 5 * 60 * 1000) return;
    if (Date.now() - lastLocalMutationTime < 3500) return;

    void executeCloudSync(true);
  }, 60000);

  const handleFocusOrVisibility = () => {
    recordInteraction();
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
      if (Date.now() - lastLocalMutationTime < 3500) return;
      if (Date.now() - lastSuccessfulSyncTime < 20000) return;
      void executeCloudSync(true);
    }
  };

  window.addEventListener('focus', handleFocusOrVisibility);
  document.addEventListener('visibilitychange', handleFocusOrVisibility);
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

export function useHabitStore() {
  const store = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  useEffect(() => {
    initGlobalSyncCoordinator();
  }, []);

  const syncWithCloud = useCallback((isBackground = false) => {
    return executeCloudSync(isBackground);
  }, []);

  const loadHistoricalLogs = useCallback(() => {
    return executeHistoricalLogLoad();
  }, []);

  const sessionId = store.currentUser?.id;
  const generation = sessionGeneration;
  const hasSession = () => generation === sessionGeneration && sessionId && isUnlocked();

  function persistHabitsAndLogs() {
    schedulePersistLocalData(globalHabits, globalLogs, sessionId);
    updateStoreSnapshot();
    broadcastLocalUpdate();
  }

  const toggleHabit = async (
    habitId: string,
    dateStr: string,
    completed?: boolean,
    value?: number
  ) => {
    const habit = globalHabits.find((h) => h.id === habitId);
    if (!hasSession() || !habit) return;
    const key = `${habitId}_${dateStr}`;
    const currentLog = globalLogs[key];
    const newCompleted = completed ?? !currentLog?.completed;
    const now = new Date().toISOString();
    const updatedLog: HabitLog = {
      id: currentLog?.id || generateId(),
      habit_id: habitId,
      date: dateStr,
      completed: newCompleted,
      value: value ?? (newCompleted ? habit.target_value || 1 : 0),
      created_at: currentLog?.created_at || now,
      updated_at: now,
    };

    globalLogs = { ...globalLogs, [key]: updatedLog };
    queueCloudWrite(`log:${key}`, () => saveHabitLogAction(updatedLog, sessionId), {
      log: updatedLog,
      userId: sessionId,
    });
    schedulePersistLocalData(globalHabits, globalLogs, sessionId);
    updateStoreSnapshot();
    broadcastLogDelta({ [key]: updatedLog });
  };

  const saveHabitLogsBatch = async (
    entries: Array<{ habitId: string; dateStr: string; completed?: boolean; value?: number }>
  ) => {
    if (!hasSession() || entries.length === 0) return;
    const now = new Date().toISOString();
    const nextLogs = { ...globalLogs };
    const deltaLogs: Record<string, HabitLog> = {};
    let hasUpdates = false;

    for (const { habitId, dateStr, completed, value } of entries) {
      const habit = globalHabits.find((h) => h.id === habitId);
      if (!habit) continue;
      const key = `${habitId}_${dateStr}`;
      const currentLog = nextLogs[key];
      const newCompleted = completed ?? !currentLog?.completed;
      const updatedLog: HabitLog = {
        id: currentLog?.id || generateId(),
        habit_id: habitId,
        date: dateStr,
        completed: newCompleted,
        value: value ?? (newCompleted ? habit.target_value || 1 : 0),
        created_at: currentLog?.created_at || now,
        updated_at: now,
      };
      nextLogs[key] = updatedLog;
      deltaLogs[key] = updatedLog;
      queueCloudWrite(`log:${key}`, () => saveHabitLogAction(updatedLog, sessionId), {
        log: updatedLog,
        userId: sessionId,
      });
      hasUpdates = true;
    }

    if (!hasUpdates) return;
    globalLogs = nextLogs;
    schedulePersistLocalData(globalHabits, globalLogs, sessionId);
    updateStoreSnapshot();
    broadcastLogDelta(deltaLogs);
  };

  const addHabit = async (habitData: Omit<Habit, 'id' | 'created_at' | 'order' | 'archived'>) => {
    if (!hasSession()) return;
    const newHabit: Habit = {
      ...habitData,
      id: generateId(),
      archived: false,
      order: globalHabits.reduce((max, habit) => Math.max(max, habit.order), -1) + 1,
      created_at: new Date().toISOString(),
    };
    globalHabits = [...globalHabits, newHabit];
    queueCloudWrite(`habit:${newHabit.id}`, () => saveHabitAction(newHabit, sessionId));
    persistHabitsAndLogs();
    return newHabit;
  };

  const updateHabit = async (habitId: string, updates: Partial<Habit>) => {
    if (!hasSession()) return;
    const original = globalHabits.find((habit) => habit.id === habitId);
    if (!original) return;
    const updated = { ...original, ...updates, updated_at: new Date().toISOString() };
    globalHabits = globalHabits.map((habit) => (habit.id === habitId ? updated : habit));
    queueCloudWrite(`habit:${habitId}`, () => saveHabitAction(updated, sessionId));
    persistHabitsAndLogs();
  };

  const deleteHabit = async (habitId: string) => {
    if (!hasSession()) return;
    globalHabits = globalHabits.filter((habit) => habit.id !== habitId);
    globalLogs = Object.fromEntries(
      Object.entries(globalLogs).filter(([, log]) => log.habit_id !== habitId)
    );
    for (const key of pendingWrites.keys()) {
      if (key.startsWith(`log:${habitId}_`)) {
        pendingWrites.delete(key);
        if (sessionId) removePendingKey(sessionId, key);
      }
    }
    queueCloudWrite(`habit:${habitId}`, () => deleteHabitAction(habitId, sessionId));
    persistHabitsAndLogs();
  };

  const reorderHabits = async (orderedHabits: Habit[]) => {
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
  };

  const saveDayNote = (dateStr: string, content: string) => {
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
  };

  return {
    habits: store.activeHabits,
    allHabits: store.habits,
    logs: store.logs,
    dayNotes: store.dayNotes,
    currentUser: store.currentUser,
    lastAccountActiveAt: store.lastAccountActiveAt,
    isLoading: store.isLoading,
    isInitialSyncDone: store.isInitialSyncDone,
    isSyncing: store.isSyncing,
    isHistoryLoaded: store.isHistoryLoaded,
    isLoadingHistory: store.isLoadingHistory,
    syncError: store.syncError,
    isCloudReady: store.isCloudReady,
    toggleHabit,
    saveHabitLogsBatch,
    addHabit,
    updateHabit,
    deleteHabit,
    reorderHabits,
    syncWithCloud,
    loadHistoricalLogs,
    saveDayNote,
    setCurrentUser,
  };
}
