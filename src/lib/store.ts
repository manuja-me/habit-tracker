'use client';

import { useEffect, useCallback, useSyncExternalStore } from 'react';
import type { Habit, HabitLog } from './types';
import {
  getHabitsAndLogsAction,
  saveHabitAction,
  deleteHabitAction,
  saveHabitLogAction,
  reorderHabitsAction,
  saveDayNoteAction,
} from './server/actions';
import {
  generateId,
  INITIALIZED_KEY,
  LAST_USER_KEY,
  getHabitsStorageKey,
  getLogsStorageKey,
  getLogsSyncCursorStorageKey,
  getDayNotesStorageKey,
  getDayNotesMetaStorageKey,
  persistLocalData,
  persistHabitsOnly,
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
  syncError: string | null;
  isCloudReady: boolean;
}

// Global in-memory state
let globalHabits: Habit[] = [];
let globalLogs: Record<string, HabitLog> = {};
let globalDayNotes: Record<string, string> = {};
let globalCurrentUser: StoreUser | null = null;
let globalLastAccountActiveAt: string | null = null;
let globalIsCloudReady = true;
let globalIsSyncing = false;
let globalSyncError: string | null = null;
let isStorageLoaded = false;
let isInitialSyncDone = false;
let globalLogsSyncCursor: string | null = null;
let hasHydratedLogs = false;
let sessionGeneration = 0;
let listeners: Array<() => void> = [];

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
    syncError: globalSyncError,
    isCloudReady: globalIsCloudReady,
  };
  for (const listener of listeners) {
    listener();
  }
}

type CloudWrite = () => Promise<{ success: boolean; error?: string }>;
const pendingWrites = new Map<string, CloudWrite>();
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
          pendingWrites.set(key, () => saveHabitLogAction(log, userId));
        }
      } else if (key.startsWith('habit:')) {
        const habitId = key.slice(6);
        const habit = globalHabits.find((h) => h.id === habitId);
        if (habit) {
          pendingWrites.set(key, () => saveHabitAction(habit, userId));
        } else {
          pendingWrites.set(key, () => deleteHabitAction(habitId, userId));
        }
      } else if (key.startsWith('note:')) {
        const dateStr = key.slice(5);
        const content = globalDayNotes[dateStr] || '';
        pendingWrites.set(key, () => saveDayNoteAction(dateStr, content, userId));
      } else if (key === 'order') {
        pendingWrites.set('order', () => reorderHabitsAction(globalHabits, userId));
      }
    }
  } catch {}
}

function flushPendingWrites() {
  if (activeWritePromise) return activeWritePromise;
  if (!pendingWrites.size) return Promise.resolve(true);

  const generation = sessionGeneration;
  activeWritePromise = (async () => {
    let failure = '';
    const attempted = new Set<CloudWrite>();
    while (generation === sessionGeneration && isUnlocked()) {
      const next = [...pendingWrites].find(([, write]) => !attempted.has(write));
      if (!next) break;
      const [key, write] = next;
      attempted.add(write);
      let result;
      try {
        result = await write();
      } catch {
        result = { success: false, error: 'Could not save changes. Sync to retry.' };
      }
      if (generation !== sessionGeneration) return false;
      if (pendingWrites.get(key) !== write) continue;
      if (result.success) {
        pendingWrites.delete(key);
        if (globalCurrentUser) removePendingKey(globalCurrentUser.id, key);
      } else {
        failure = result.error || 'Could not save changes. Sync to retry.';
      }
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

function queueCloudWrite(key: string, write: CloudWrite) {
  lastLocalMutationTime = Date.now();
  localRevision++;
  pendingWrites.set(key, write);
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
        event.data?.type === 'SYNC_STATE' &&
        globalCurrentUser &&
        event.data.userId === globalCurrentUser.id &&
        !pendingWrites.size &&
        isUnlocked()
      ) {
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

function areHabitLogsEqual(a: HabitLog, b: HabitLog): boolean {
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

function getLogsCutoffDateString(now: Date = new Date()): string {
  const cutoffDate = new Date(now);
  cutoffDate.setDate(cutoffDate.getDate() - 370);
  return cutoffDate.toISOString().split('T')[0];
}

function persistLogsSyncCursor(userId: string, cursor: string) {
  if (typeof window === 'undefined' || !userId || !cursor) return;
  try {
    localStorage.setItem(getLogsSyncCursorStorageKey(userId), cursor);
  } catch {}
}

export function clearLocalUserData() {
  const prevUserId = globalCurrentUser?.id;
  const shouldPurgeVaultCache = Boolean(
    prevUserId && globalIsCloudReady && pendingWrites.size === 0
  );

  sessionGeneration++;
  activeSyncPromise = null;
  activeWritePromise = null;
  globalIsCloudReady = true;
  globalIsSyncing = false;
  globalSyncError = null;
  globalHabits = [];
  globalLogs = {};
  globalDayNotes = {};
  globalCurrentUser = null;
  globalLastAccountActiveAt = null;
  globalLogsSyncCursor = null;
  hasHydratedLogs = false;
  lastLocalMutationTime = 0;
  pendingWrites.clear();
  isStorageLoaded = false;
  isInitialSyncDone = false;
  if (typeof window !== 'undefined') {
    try {
      localStorage.removeItem(LAST_USER_KEY);
      if (shouldPurgeVaultCache && prevUserId) {
        const keysToPurge = [
          getHabitsStorageKey(prevUserId),
          getLogsStorageKey(prevUserId),
          getLogsSyncCursorStorageKey(prevUserId),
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
    const hasStoredLogs = localStorage.getItem(getLogsStorageKey(uid)) !== null;
    const storedCursor = localStorage.getItem(getLogsSyncCursorStorageKey(uid));
    if (hasStoredLogs && storedCursor) {
      globalLogsSyncCursor = storedCursor;
      hasHydratedLogs = true;
    } else {
      globalLogsSyncCursor = null;
      hasHydratedLogs = false;
    }
  } catch {
    globalLogsSyncCursor = null;
    hasHydratedLogs = false;
  }
  isStorageLoaded = true;
  rehydratePendingWrites(uid);
  updateStoreSnapshot();
  return { habits, logs, dayNotes };
}

let activeSyncPromise: Promise<void> | null = null;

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
      const logsSince = hasHydratedLogs && globalLogsSyncCursor ? globalLogsSyncCursor : undefined;
      const res = logsSince
        ? await getHabitsAndLogsAction(user.id, { logsSince })
        : await getHabitsAndLogsAction(user.id);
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
      try {
        if (localStorage.getItem(initializedKey) !== 'true') {
          localStorage.setItem(initializedKey, 'true');
        }
      } catch {}

      const habitsChanged = JSON.stringify(serverHabits) !== JSON.stringify(globalHabits);
      const notesChanged = JSON.stringify(serverNotes) !== JSON.stringify(globalDayNotes);
      if (notesChanged) globalDayNotes = persistDayNotes(serverNotes, user.id);

      let logsChanged = false;
      let nextLogs = globalLogs;

      if (res.logsMode === 'delta') {
        const activeHabitIds = new Set(serverHabits.filter((h) => !h.archived).map((h) => h.id));
        const cutoffDateStr = getLogsCutoffDateString();
        const ensureCloned = () => {
          if (nextLogs === globalLogs) {
            nextLogs = { ...globalLogs };
          }
        };

        for (const [key, existingLog] of Object.entries(globalLogs)) {
          if (!activeHabitIds.has(existingLog.habit_id) || existingLog.date < cutoffDateStr) {
            ensureCloned();
            delete nextLogs[key];
            logsChanged = true;
          }
        }

        for (const incomingLog of Object.values(serverLogs)) {
          if (!activeHabitIds.has(incomingLog.habit_id) || incomingLog.date < cutoffDateStr) {
            continue;
          }
          const key = `${incomingLog.habit_id}_${incomingLog.date}`;
          const existingLog = nextLogs[key];
          if (!existingLog || !areHabitLogsEqual(existingLog, incomingLog)) {
            ensureCloned();
            nextLogs[key] = incomingLog;
            logsChanged = true;
          }
        }
      } else {
        logsChanged = JSON.stringify(serverLogs) !== JSON.stringify(globalLogs);
        if (logsChanged) {
          nextLogs = serverLogs;
        }
      }

      hasHydratedLogs = true;

      if (habitsChanged) {
        globalHabits = serverHabits;
      }
      if (logsChanged) {
        globalLogs = nextLogs;
      }

      if (logsChanged) {
        persistLocalData(globalHabits, globalLogs, user.id);
      } else if (habitsChanged) {
        persistHabitsOnly(globalHabits, user.id);
      }

      if (typeof res.logsCursor === 'string' && res.logsCursor) {
        const hadCursor = Boolean(globalLogsSyncCursor);
        globalLogsSyncCursor = res.logsCursor;
        if (res.logsMode !== 'delta' || logsChanged || !hadCursor) {
          persistLogsSyncCursor(user.id, res.logsCursor);
        }
      }

      if (habitsChanged || logsChanged || notesChanged) broadcastLocalUpdate();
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

  const sessionId = store.currentUser?.id;
  const generation = sessionGeneration;
  const hasSession = () => generation === sessionGeneration && sessionId && isUnlocked();

  function persistHabitsAndLogs() {
    persistLocalData(globalHabits, globalLogs, sessionId);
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
    queueCloudWrite(`log:${key}`, () => saveHabitLogAction(updatedLog, sessionId));
    persistHabitsAndLogs();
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
    globalHabits = globalHabits.map((habit) => {
      const index = order.get(habit.id);
      return index === undefined ? habit : { ...habit, order: index };
    });
    const changed = globalHabits.filter((habit) => order.has(habit.id));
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
    syncError: store.syncError,
    isCloudReady: store.isCloudReady,
    toggleHabit,
    addHabit,
    updateHabit,
    deleteHabit,
    reorderHabits,
    syncWithCloud,
    saveDayNote,
    setCurrentUser,
  };
}
