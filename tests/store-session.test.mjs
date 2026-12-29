import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

let receive;
let finishSync;
let finishHistorySync;
let reads = 0;
let historyReads = 0;
let writes = 0;
let logWrites = 0;
let lastSyncOptions;
let lastHistoryBeforeDate;
let activeUserId = '11111111-1111-4111-8111-111111111111';
let note = '';
let rejectNote = true;
let savedLog = null;
const savedHabits = [];
let rejectLog = false;
let rejectHabit = false;
let rejectDeleteHabit = false;
let batchLogHandler = null;
let habitSaveHandler = null;
const savedLogBatches = [];
const storage = new Map();
const getItemCalls = [];
const setItemCalls = [];
const removeItemCalls = [];
const postedMessages = [];
const windowListeners = new Map();
const documentListeners = new Map();

globalThis.window = globalThis;
globalThis.addEventListener = (event, handler) => {
  if (!windowListeners.has(event)) windowListeners.set(event, []);
  windowListeners.get(event).push(handler);
};
globalThis.removeEventListener = (event, handler) => {
  const handlers = windowListeners.get(event);
  if (!handlers) return;
  windowListeners.set(
    event,
    handlers.filter((h) => h !== handler)
  );
};
globalThis.dispatchWindowEvent = (event, payload) => {
  for (const handler of [...(windowListeners.get(event) || [])]) handler(payload);
};
globalThis.document = {
  visibilityState: 'visible',
  addEventListener: (event, handler) => {
    if (!documentListeners.has(event)) documentListeners.set(event, []);
    documentListeners.get(event).push(handler);
  },
};
globalThis.dispatchDocumentEvent = (event) => {
  for (const handler of documentListeners.get(event) || []) handler();
};
globalThis.BroadcastChannel = class {
  set onmessage(handler) {
    receive = handler;
  }
  postMessage(msg) {
    postedMessages.push(msg);
  }
};
globalThis.localStorage = {
  getItem: (key) => {
    getItemCalls.push(key);
    return storage.get(key) ?? null;
  },
  setItem: (key, value) => {
    setItemCalls.push(key);
    storage.set(key, value);
  },
  removeItem: (key) => {
    removeItemCalls.push(key);
    storage.delete(key);
  },
};
globalThis.getTestHabits = (expectedUser, options) => {
  reads++;
  lastSyncOptions = options;
  assert.equal(expectedUser, activeUserId);
  return new Promise((resolve) => {
    finishSync = resolve;
  });
};
globalThis.getTestHistoricalLogs = (expectedUser, beforeDate) => {
  historyReads++;
  lastHistoryBeforeDate = beforeDate;
  assert.equal(expectedUser, activeUserId);
  return new Promise((resolve) => {
    finishHistorySync = resolve;
  });
};
globalThis.writeTestNote = async (date, value, expectedUser) => {
  writes++;
  assert.match(date, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(expectedUser, activeUserId);
  if (rejectNote) return { success: false, error: 'Cloud unavailable' };
  note = value;
  return { success: true };
};
globalThis.writeTestLog = async (log, expectedUser) => {
  logWrites++;
  assert.equal(expectedUser, activeUserId);
  if (Array.isArray(log)) {
    savedLogBatches.push(log);
    if (batchLogHandler) {
      return batchLogHandler(log, expectedUser);
    }
  }
  if (rejectLog) return { success: false, error: 'Log sync failed' };
  savedLog = Array.isArray(log) ? log[0] : log;
  return { success: true };
};
globalThis.saveTestHabit = async (habit, expectedUser) => {
  assert.equal(expectedUser, activeUserId);
  if (habitSaveHandler) {
    habitSaveHandler(habit, expectedUser);
  }
  if (rejectHabit) return { success: false, error: 'Habit save failed' };
  savedHabits.push(habit);
  return { success: true };
};
globalThis.deleteTestHabit = async (_habitId, expectedUser) => {
  assert.equal(expectedUser, activeUserId);
  if (rejectDeleteHabit) return { success: false, error: 'Delete failed' };
  return { success: true };
};

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'react') {
      return {
        url: 'data:text/javascript,export const useEffect = () => {}, useCallback = fn => fn, useSyncExternalStore = (_, snapshot) => snapshot();',
        shortCircuit: true,
      };
    }
    if (specifier === './server/actions') {
      return {
        url: 'data:text/javascript,export const getHabitsAndLogsAction = globalThis.getTestHabits; export const getHistoricalHabitLogsAction = globalThis.getTestHistoricalLogs; export const saveHabitAction = globalThis.saveTestHabit, deleteHabitAction = globalThis.deleteTestHabit, saveHabitLogAction = globalThis.writeTestLog, saveHabitLogsBatchAction = globalThis.writeTestLog, reorderHabitsAction = async () => ({ success: true }), saveDayNoteAction = globalThis.writeTestNote, savePausePeriodsAction = async () => ({ success: true });',
        shortCircuit: true,
      };
    }
    try {
      return nextResolve(specifier, context);
    } catch (error) {
      if (!specifier.startsWith('.') || specifier.endsWith('.ts')) throw error;
      return nextResolve(`${specifier}.ts`, context);
    }
  },
});

const {
  useHabitStore,
  setCurrentUser,
  clearLocalUserData,
  loadLocalDataFromStorage,
  hydrateHabitStore,
  reconcileHydratedLocalData,
  initGlobalSyncCoordinator,
  broadcastSignOut,
  subscribeToSignOut,
  SIGN_OUT_STORAGE_KEY,
} = await import('../src/lib/store.ts');
const { isAuthError } = await import('../src/lib/auth/errors.ts');
const { getTodayDateString } = await import('../src/lib/utils/date.ts');

test('habit store uses StoreUser model, isolates accounts, deduplicates reads, and retries failed note writes', async () => {
  const userA = {
    id: '11111111-1111-4111-8111-111111111111',
    username: 'Alice',
    email: 'alice@example.com',
    avatarUrl: 'https://lh3.googleusercontent.com/a/alice',
    provider: 'google',
  };
  const userB = {
    id: '22222222-2222-4222-8222-222222222222',
    username: 'Bob',
    email: 'bob@example.com',
    avatarUrl: null,
    provider: 'email',
  };
  const habitA = { id: 'habit-a', title: 'Private habit', archived: false, order: 0 };

  setCurrentUser(userA);
  assert.deepEqual(useHabitStore().currentUser, userA);
  assert.deepEqual(loadLocalDataFromStorage(userB.id).habits, []);

  receive({ data: { type: 'SYNC_STATE', userId: userB.id, habits: [{ id: 'habit-b' }] } });
  assert.deepEqual(useHabitStore().habits, []);

  receive({ data: { type: 'SYNC_STATE', userId: userA.id, habits: [habitA] } });
  assert.deepEqual(useHabitStore().habits, [habitA]);

  const syncing = useHabitStore().syncWithCloud();
  const secondSync = useHabitStore().syncWithCloud();
  assert.equal(reads, 1);

  clearLocalUserData();
  finishSync({ success: true, isConfigured: true, user: userA, habits: [habitA] });
  await Promise.all([syncing, secondSync]);
  assert.equal(useHabitStore().currentUser, null);
  assert.deepEqual(useHabitStore().habits, []);

  setCurrentUser(userA);
  const date = getTodayDateString();
  const oldSessionSave = useHabitStore().saveDayNote;
  oldSessionSave(date, 'draft');
  await useHabitStore().syncWithCloud();
  assert.equal(reads, 1);
  assert.equal(useHabitStore().dayNotes[date], 'draft');
  assert.equal(useHabitStore().syncError, 'Cloud unavailable');
  assert.equal(JSON.parse(storage.get(`zenith_day_notes_${userA.id}`))[date], 'draft');

  rejectNote = false;
  const retry = useHabitStore().syncWithCloud();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(writes, 2);
  assert.equal(note, 'draft');
  assert.equal(reads, 2);
  finishSync({ success: true, isConfigured: true, user: userA, dayNotes: { [date]: note } });
  await retry;
  assert.equal(useHabitStore().syncError, null);
  assert.equal(useHabitStore().dayNotes[date], 'draft');

  activeUserId = userB.id;
  setCurrentUser(userB);
  oldSessionSave(date, 'stale draft');
  assert.equal(useHabitStore().dayNotes[date], undefined);
  assert.equal(writes, 2);

  storage.set('zenith_habits_owner', JSON.stringify([habitA]));
  assert.deepEqual(loadLocalDataFromStorage(userB.id).habits, []);
  assert.deepEqual(loadLocalDataFromStorage(undefined).habits, []);
});

test('clearLocalUserData purges user-scoped vault keys when synced and preserves them when pending writes remain or in local-only mode', async () => {
  clearLocalUserData();
  storage.clear();
  reads = 0;
  writes = 0;
  rejectNote = false;
  activeUserId = '33333333-3333-4333-8333-333333333333';
  const user = {
    id: activeUserId,
    username: 'Vault',
    email: 'vault@example.com',
    avatarUrl: null,
    provider: 'email',
  };
  const vaultKeys = [
    `zenith_habits_${activeUserId}`,
    `zenith_logs_${activeUserId}`,
    `zenith_logs_watermark_${activeUserId}`,
    `zenith_history_loaded_${activeUserId}`,
    `zenith_day_notes_${activeUserId}`,
    `zenith_day_notes_meta_${activeUserId}`,
    `zenith_projects_v1_${activeUserId}`,
    `zenith_last_visit_at_${activeUserId}`,
    `zenith_last_ack_absence_at_${activeUserId}`,
    `zenith_pending_keys_${activeUserId}`,
    'zenith_player_level',
  ];
  const seedVaultKeys = () => {
    for (const key of vaultKeys) {
      storage.set(key, JSON.stringify({ seeded: true }));
    }
    storage.set('zenith_habits_other-user', JSON.stringify([{ id: 'other-habit' }]));
  };

  // 1. Synced cloud mode: clearLocalUserData purges all user-scoped vault keys + level
  setCurrentUser(user);
  const cloudSync = useHabitStore().syncWithCloud();
  finishSync({ success: true, isConfigured: true, user, habits: [], logs: {}, dayNotes: {} });
  await cloudSync;
  seedVaultKeys();
  clearLocalUserData();
  for (const key of vaultKeys) {
    assert.equal(storage.has(key), false, `expected ${key} to be purged on sign-out`);
  }
  assert.equal(storage.has('zenith_habits_other-user'), true);

  // 2. Pending writes remain: clearLocalUserData preserves vault keys to avoid data loss
  setCurrentUser(user);
  rejectNote = true;
  const date = getTodayDateString();
  useHabitStore().saveDayNote(date, 'unsynced draft');
  await useHabitStore().syncWithCloud();
  for (const key of vaultKeys) {
    if (!storage.has(key)) storage.set(key, JSON.stringify({ seeded: true }));
  }
  clearLocalUserData();
  for (const key of vaultKeys) {
    assert.equal(
      storage.has(key),
      true,
      `expected ${key} to be preserved when pending writes remain`
    );
  }

  // 3. Local-only / unconfigured mode: clearLocalUserData preserves vault keys
  setCurrentUser(user);
  rejectNote = false;
  const localSync = useHabitStore().syncWithCloud();
  await new Promise((resolve) => setImmediate(resolve));
  finishSync({ success: true, isConfigured: false, user });
  await localSync;
  seedVaultKeys();
  clearLocalUserData();
  for (const key of vaultKeys) {
    assert.equal(storage.has(key), true, `expected ${key} to be preserved in local-only mode`);
  }
});

test('toggleHabit persists skipped logs optimistically, enforces date bounds, and retries failed cloud writes', async () => {
  clearLocalUserData();
  storage.clear();
  reads = 0;
  logWrites = 0;
  savedLog = null;
  rejectLog = true;

  activeUserId = '44444444-4444-4444-8444-444444444444';
  const user = {
    id: activeUserId,
    username: 'SkipTester',
    email: 'skip@example.com',
    avatarUrl: null,
    provider: 'email',
  };
  const today = getTodayDateString();
  const [y, m, d] = today.split('-').map(Number);
  const tomorrowDate = new Date(y, m - 1, d + 1);
  const tomorrow = `${tomorrowDate.getFullYear()}-${String(tomorrowDate.getMonth() + 1).padStart(2, '0')}-${String(tomorrowDate.getDate()).padStart(2, '0')}`;
  const yesterdayDate = new Date(y, m - 1, d - 1);
  const yesterday = `${yesterdayDate.getFullYear()}-${String(yesterdayDate.getMonth() + 1).padStart(2, '0')}-${String(yesterdayDate.getDate()).padStart(2, '0')}`;

  const habit = {
    id: '55555555-5555-4555-8555-555555555555',
    title: 'Daily Walk',
    category: 'fitness',
    color: '#A83B24',
    icon: 'Flame',
    type: 'boolean',
    nature: 'do',
    target_value: 1,
    frequency: 'daily',
    archived: false,
    order: 0,
    created_at: today,
  };

  setCurrentUser(user);
  receive({ data: { type: 'SYNC_STATE', userId: user.id, habits: [habit], logs: {} } });

  // Future date and date before creation must be ignored when marking skipped
  await useHabitStore().toggleHabit(habit.id, tomorrow, false, 0, 'skipped');
  await useHabitStore().toggleHabit(habit.id, yesterday, false, 0, 'skipped');
  assert.equal(useHabitStore().logs[`${habit.id}_${tomorrow}`], undefined);
  assert.equal(useHabitStore().logs[`${habit.id}_${yesterday}`], undefined);

  // Eligible date (today) saves optimistically to memory + localStorage (flushed on pagehide) and queues cloud write
  await useHabitStore().toggleHabit(habit.id, today, false, 0, 'skipped');
  const key = `${habit.id}_${today}`;
  assert.equal(useHabitStore().logs[key]?.status, 'skipped');
  assert.equal(useHabitStore().logs[key]?.completed, false);
  assert.equal(useHabitStore().logs[key]?.value, 0);
  globalThis.dispatchWindowEvent('pagehide');
  const persisted = JSON.parse(storage.get(`zenith_logs_${user.id}`));
  assert.equal(persisted[key]?.status, 'skipped');

  // First sync attempt fails and keeps pending write queued
  await useHabitStore().syncWithCloud();
  assert.equal(useHabitStore().syncError, 'Log sync failed');
  assert.equal(logWrites >= 1, true);

  // Retry succeeds when cloud recovers
  rejectLog = false;
  const retrySync = useHabitStore().syncWithCloud();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(savedLog?.status, 'skipped');
  assert.equal(savedLog?.completed, false);
  finishSync({
    success: true,
    isConfigured: true,
    user,
    habits: [habit],
    logs: { [key]: savedLog },
  });
  await retrySync;
  assert.equal(useHabitStore().syncError, null);
  assert.equal(useHabitStore().logs[key]?.status, 'skipped');
});

test('archiveHabit moves a habit from habits to archivedHabits without deleting logs, and restoreHabit returns it', async () => {
  clearLocalUserData();
  storage.clear();
  savedHabits.length = 0;
  rejectLog = false;
  activeUserId = '44444444-4444-4444-8444-444444444444';
  const user = {
    id: activeUserId,
    username: 'Archiver',
    email: 'archiver@example.com',
    avatarUrl: null,
    provider: 'email',
  };

  setCurrentUser(user);
  const created = await useHabitStore().addHabit({
    title: 'Morning pages',
    description: 'Write 3 pages',
    category: 'mindfulness',
    color: '#A83B24',
    icon: 'Flame',
    type: 'boolean',
    nature: 'do',
    target_value: 1,
    frequency: 'daily',
  });
  assert.ok(created);

  const today = getTodayDateString();
  await useHabitStore().toggleHabit(created.id, today, true, 1);
  const logKey = `${created.id}_${today}`;
  assert.equal(useHabitStore().habits.length, 1);
  assert.equal(useHabitStore().archivedHabits.length, 0);
  assert.equal(useHabitStore().logs[logKey]?.completed, true);

  await useHabitStore().archiveHabit(created.id);
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(useHabitStore().habits.length, 0);
  assert.equal(useHabitStore().archivedHabits.length, 1);
  assert.equal(useHabitStore().archivedHabits[0].id, created.id);
  assert.equal(useHabitStore().archivedHabits[0].archived, true);
  assert.equal(useHabitStore().logs[logKey]?.completed, true);
  assert.equal(savedHabits.at(-1)?.archived, true);

  await useHabitStore().restoreHabit(created.id);
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(useHabitStore().habits.length, 1);
  assert.equal(useHabitStore().habits[0].id, created.id);
  assert.equal(useHabitStore().habits[0].archived, false);
  assert.equal(useHabitStore().archivedHabits.length, 0);
  assert.equal(useHabitStore().logs[logKey]?.completed, true);
  assert.equal(savedHabits.at(-1)?.archived, false);
});

test('watermark delta sync merges changed logs, prunes deleted habits, and falls back on missing/stale watermarks', async () => {
  clearLocalUserData();
  storage.clear();
  postedMessages.length = 0;
  reads = 0;
  lastSyncOptions = undefined;
  activeUserId = '44444444-4444-4444-8444-444444444444';
  const user = {
    id: activeUserId,
    username: 'Delta',
    email: 'delta@example.com',
    avatarUrl: null,
    provider: 'email',
  };
  const habit1 = {
    id: 'h-1',
    title: 'Read',
    archived: false,
    order: 0,
    target_value: 1,
    created_at: '2026-01-01T00:00:00.000Z',
  };
  const habit2 = {
    id: 'h-2',
    title: 'Run',
    archived: false,
    order: 1,
    target_value: 1,
    created_at: '2026-01-01T00:00:00.000Z',
  };
  const today = getTodayDateString();
  const initialWatermark = new Date(Date.now() - 60_000).toISOString();
  const log1 = {
    id: 'log-1',
    habit_id: 'h-1',
    date: today,
    completed: true,
    value: 1,
    created_at: initialWatermark,
    updated_at: initialWatermark,
  };
  const log2 = {
    id: 'log-2',
    habit_id: 'h-2',
    date: today,
    completed: true,
    value: 1,
    created_at: initialWatermark,
    updated_at: initialWatermark,
  };

  setCurrentUser(user);

  // 1. Initial sync has no watermark -> full 60-day window sync
  const sync1 = useHabitStore().syncWithCloud();
  assert.equal(lastSyncOptions, undefined);
  finishSync({
    success: true,
    isConfigured: true,
    user,
    habits: [habit1, habit2],
    logs: { [`h-1_${today}`]: log1, [`h-2_${today}`]: log2 },
    dayNotes: {},
    syncMode: 'window',
    syncedAt: initialWatermark,
    windowStartDate: '2026-10-26',
  });
  await sync1;
  assert.equal(storage.get(`zenith_logs_watermark_${activeUserId}`), initialWatermark);
  assert.equal(Object.keys(useHabitStore().logs).length, 2);

  // 2. Subsequent steady-state sync passes sinceUpdatedAt and handles 0 rows without mutating logs or JSON.stringify on logs
  const prevLogsRef = useHabitStore().logs;
  const watermark2 = new Date().toISOString();
  const origStringify = JSON.stringify;
  let stringifiedLogs = false;
  JSON.stringify = (value, ...rest) => {
    if (value === prevLogsRef) stringifiedLogs = true;
    return origStringify(value, ...rest);
  };
  try {
    const sync2 = useHabitStore().syncWithCloud(true);
    assert.deepEqual(lastSyncOptions, { sinceUpdatedAt: initialWatermark });
    finishSync({
      success: true,
      isConfigured: true,
      user,
      habits: [habit1, habit2],
      logs: {},
      dayNotes: {},
      syncMode: 'delta',
      syncedAt: watermark2,
    });
    await sync2;
  } finally {
    JSON.stringify = origStringify;
  }
  assert.equal(
    stringifiedLogs,
    false,
    'steady-state delta sync must not JSON.stringify globalLogs'
  );
  assert.equal(
    useHabitStore().logs,
    prevLogsRef,
    'steady-state 0-row delta must keep logs reference'
  );
  assert.equal(storage.get(`zenith_logs_watermark_${activeUserId}`), watermark2);

  // 3. Delta sync merges updated log AND prunes logs for deleted habit2
  const updatedLog1 = { ...log1, completed: false, value: 0, updated_at: watermark2 };
  const sync3 = useHabitStore().syncWithCloud(true);
  assert.deepEqual(lastSyncOptions, { sinceUpdatedAt: watermark2 });
  finishSync({
    success: true,
    isConfigured: true,
    user,
    habits: [habit1],
    logs: { [`h-1_${today}`]: updatedLog1 },
    dayNotes: {},
    syncMode: 'delta',
    syncedAt: watermark2,
  });
  await sync3;
  assert.equal(useHabitStore().logs[`h-1_${today}`].completed, false);
  assert.equal(useHabitStore().logs[`h-2_${today}`], undefined);

  // 4. Stale (>370 days) or invalid watermark in localStorage falls back to full-window sync
  clearLocalUserData();
  storage.clear();
  setCurrentUser(user);
  storage.set(`zenith_logs_watermark_${activeUserId}`, 'not-a-valid-date');
  loadLocalDataFromStorage(activeUserId);
  const syncInvalid = useHabitStore().syncWithCloud();
  assert.equal(lastSyncOptions, undefined);
  finishSync({
    success: true,
    isConfigured: true,
    user,
    habits: [habit1],
    logs: {},
    dayNotes: {},
    syncMode: 'window',
    syncedAt: watermark2,
  });
  await syncInvalid;

  clearLocalUserData();
  storage.clear();
  setCurrentUser(user);
  const staleWatermark = new Date(Date.now() - 400 * 24 * 60 * 60 * 1000).toISOString();
  storage.set(`zenith_logs_watermark_${activeUserId}`, staleWatermark);
  loadLocalDataFromStorage(activeUserId);
  const syncStale = useHabitStore().syncWithCloud();
  assert.equal(lastSyncOptions, undefined);
  finishSync({
    success: true,
    isConfigured: true,
    user,
    habits: [habit1],
    logs: {},
    dayNotes: {},
    syncMode: 'window',
    syncedAt: watermark2,
  });
  await syncStale;
});

test('SYNC_DELTA updates single log across tabs and loadHistoricalLogs merges older rows without clobbering newer ones', async () => {
  clearLocalUserData();
  storage.clear();
  postedMessages.length = 0;
  historyReads = 0;
  rejectLog = false;
  activeUserId = '55555555-5555-4555-8555-555555555555';
  const user = {
    id: activeUserId,
    username: 'CrossTab',
    email: 'cross@example.com',
    avatarUrl: null,
    provider: 'email',
  };
  const habit = {
    id: 'h-cross',
    title: 'Meditate',
    archived: false,
    order: 0,
    target_value: 1,
    created_at: '2025-01-01T00:00:00.000Z',
  };
  const today = getTodayDateString();
  const recentLog = {
    id: 'log-recent',
    habit_id: habit.id,
    date: today,
    completed: true,
    value: 1,
    created_at: '2026-12-25T00:00:00.000Z',
    updated_at: '2026-12-25T00:00:00.000Z',
  };

  setCurrentUser(user);
  const initSync = useHabitStore().syncWithCloud();
  finishSync({
    success: true,
    isConfigured: true,
    user,
    habits: [habit],
    logs: { [`${habit.id}_${today}`]: recentLog },
    dayNotes: {},
    syncMode: 'window',
    syncedAt: new Date().toISOString(),
    windowStartDate: '2026-10-26',
  });
  await initSync;

  // Receive SYNC_DELTA from another tab for same user
  const deltaLog = {
    id: 'log-delta',
    habit_id: habit.id,
    date: '2026-12-24',
    completed: true,
    value: 1,
    created_at: '2026-12-24T10:00:00.000Z',
    updated_at: '2026-12-24T10:00:00.000Z',
  };
  receive({
    data: {
      type: 'SYNC_DELTA',
      userId: activeUserId,
      logs: { [`${habit.id}_2026-12-24`]: deltaLog },
    },
  });
  assert.deepEqual(useHabitStore().logs[`${habit.id}_2026-12-24`], deltaLog);
  assert.deepEqual(useHabitStore().logs[`${habit.id}_${today}`], recentLog);

  // Ignore SYNC_DELTA for different user
  receive({
    data: {
      type: 'SYNC_DELTA',
      userId: 'other-user',
      logs: { [`${habit.id}_2026-12-23`]: { ...deltaLog, date: '2026-12-23' } },
    },
  });
  assert.equal(useHabitStore().logs[`${habit.id}_2026-12-23`], undefined);

  // Deduplicated historical load merges older rows and sets history flag
  const hist1 = useHabitStore().loadHistoricalLogs();
  const hist2 = useHabitStore().loadHistoricalLogs();
  assert.equal(historyReads, 1);
  assert.equal(lastHistoryBeforeDate, '2026-10-26');
  const oldLog = {
    id: 'log-old',
    habit_id: habit.id,
    date: '2026-03-01',
    completed: true,
    value: 1,
    created_at: '2026-03-01T10:00:00.000Z',
    updated_at: '2026-03-01T10:00:00.000Z',
  };
  finishHistorySync({
    success: true,
    isConfigured: true,
    logs: { [`${habit.id}_2026-03-01`]: oldLog },
    rangeStartDate: '2025-12-20',
    rangeEndDate: '2026-10-26',
  });
  await Promise.all([hist1, hist2]);
  assert.equal(useHabitStore().isHistoryLoaded, true);
  assert.equal(storage.get(`zenith_history_loaded_${activeUserId}`), 'true');
  assert.deepEqual(useHabitStore().logs[`${habit.id}_2026-03-01`], oldLog);

  // Calling loadHistoricalLogs again after loaded is a no-op
  await useHabitStore().loadHistoricalLogs();
  assert.equal(historyReads, 1);
});

test('rapid habit toggles debounce localStorage writes, send compact SYNC_DELTA, and flush synchronously on pagehide/visibilitychange', async () => {
  clearLocalUserData();
  storage.clear();
  setItemCalls.length = 0;
  postedMessages.length = 0;
  logWrites = 0;
  rejectLog = true;
  activeUserId = '66666666-6666-4666-8666-666666666666';
  const user = {
    id: activeUserId,
    username: 'Debounce',
    email: 'debounce@example.com',
    avatarUrl: null,
    provider: 'email',
  };
  const habits = Array.from({ length: 10 }, (_, idx) => ({
    id: `habit-${idx}`,
    title: `Habit ${idx}`,
    archived: false,
    order: idx,
    target_value: 1,
    created_at: '2026-01-01T00:00:00.000Z',
  }));
  const today = getTodayDateString();

  setCurrentUser(user);
  const initSync = useHabitStore().syncWithCloud();
  finishSync({
    success: true,
    isConfigured: true,
    user,
    habits,
    logs: {},
    dayNotes: {},
    syncMode: 'window',
    syncedAt: new Date().toISOString(),
  });
  await initSync;
  // Flush initial sync persistence so we start clean
  globalThis.dispatchWindowEvent('pagehide');
  setItemCalls.length = 0;
  postedMessages.length = 0;

  // Toggle 10 habits rapidly while offline
  const logsKey = `zenith_logs_${activeUserId}`;
  const { toggleHabit } = useHabitStore();
  for (const h of habits) {
    await toggleHabit(h.id, today);
  }
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(logWrites >= 1, 'offline toggle should attempt cloud write');

  // Zero synchronous full-log localStorage.setItem calls during the 10 toggles
  const syncLogWrites = setItemCalls.filter((k) => k === logsKey);
  assert.equal(syncLogWrites.length, 0, 'toggleHabit must not synchronously write full logs');

  // Every toggle sent a compact SYNC_DELTA with exactly 1 log entry
  assert.equal(postedMessages.length, 10);
  for (const msg of postedMessages) {
    assert.equal(msg.type, 'SYNC_DELTA');
    assert.equal(Object.keys(msg.logs).length, 1);
  }

  // Trigger hidden visibilitychange -> flushes logs & pending keys synchronously in 1 write
  globalThis.document.visibilityState = 'hidden';
  globalThis.dispatchDocumentEvent('visibilitychange');
  globalThis.document.visibilityState = 'visible';

  const flushedLogWrites = setItemCalls.filter((k) => k === logsKey);
  assert.equal(flushedLogWrites.length, 1, 'visibilitychange hidden must flush logs in one write');

  const persistedLogs = JSON.parse(storage.get(logsKey));
  assert.equal(Object.keys(persistedLogs).length, 10);
  const pendingKeys = JSON.parse(storage.get(`zenith_pending_keys_${activeUserId}`));
  assert.equal(pendingKeys.length, 10);

  // Also verify deferred debounce timer coalesces multiple rapid toggles into 1 write without unload
  setItemCalls.length = 0;
  for (let i = 0; i < 5; i++) {
    await toggleHabit(habits[i].id, today);
  }
  assert.equal(
    setItemCalls.filter((k) => k === logsKey).length,
    0,
    'rapid toggles must not write synchronously before debounce timer fires'
  );
  await new Promise((resolve) => setTimeout(resolve, 350));
  assert.equal(
    setItemCalls.filter((k) => k === logsKey).length,
    1,
    'debounced timer must coalesce 5 rapid toggles into a single localStorage write'
  );
});

test('applyImportedData leaves matched habits unchanged under duplicateMode skip and updates them under overwrite', async () => {
  const existingWeeklyId = 'eeeeeeee-1111-4111-8111-111111111111';
  const newHabitId = 'ffffffff-1111-4111-8111-111111111111';
  const existingHabit = {
    id: existingWeeklyId,
    title: 'Weekly Run',
    description: 'Keep 3x/wk',
    category: 'fitness',
    color: '#2A5C43',
    icon: 'Flame',
    type: 'boolean',
    nature: 'do',
    target_value: 1,
    target_unit: '',
    frequency: 'weekly',
    custom_days: [],
    weekly_target: 3,
    archived: false,
    order: 0,
    created_at: '2026-01-01T00:00:00.000Z',
  };

  const { applyImportedData } = useHabitStore();

  // Seed initial weekly habit
  const seedRes = applyImportedData({
    habits: [existingHabit],
    logs: [],
    dayNotes: {},
    duplicateMode: 'overwrite',
  });
  assert.equal(seedRes.habitsCreated, 1);

  // Import with duplicateMode: 'skip' containing modified matched habit + 1 new habit
  const skipRes = applyImportedData({
    habits: [
      { ...existingHabit, title: 'Mutated Title', frequency: 'daily', weekly_target: undefined },
      { ...existingHabit, id: newHabitId, title: 'New Habit', weekly_target: 5 },
    ],
    logs: [],
    dayNotes: {},
    duplicateMode: 'skip',
  });
  assert.equal(skipRes.habitsUpdated, 0);
  assert.equal(skipRes.habitsCreated, 1);

  const afterSkip = useHabitStore().allHabits.find((h) => h.id === existingWeeklyId);
  assert.equal(afterSkip?.title, 'Weekly Run');
  assert.equal(afterSkip?.frequency, 'weekly');
  assert.equal(afterSkip?.weekly_target, 3);

  // Import with duplicateMode: 'overwrite' updates matched habit
  const overwriteRes = applyImportedData({
    habits: [{ ...existingHabit, title: 'Updated Weekly Run', weekly_target: 5 }],
    logs: [],
    dayNotes: {},
    duplicateMode: 'overwrite',
  });
  assert.equal(overwriteRes.habitsUpdated, 1);
  const afterOverwrite = useHabitStore().allHabits.find((h) => h.id === existingWeeklyId);
  assert.equal(afterOverwrite?.title, 'Updated Weekly Run');
  assert.equal(afterOverwrite?.weekly_target, 5);
});

test('coalesces pending-key persistence across 50-log batches, prevents sync resurrection, coalesces deleteHabit, and cancels timers on user switch', async () => {
  clearLocalUserData();
  storage.clear();
  rejectLog = false;
  rejectDeleteHabit = false;
  logWrites = 0;

  activeUserId = '77777777-7777-4777-8777-777777777777';
  const pendingKey = `zenith_pending_keys_${activeUserId}`;
  const user = {
    id: activeUserId,
    username: 'BatchUser',
    email: 'batch@example.com',
    avatarUrl: null,
    provider: 'email',
  };
  const habits = Array.from({ length: 5 }, (_, idx) => ({
    id: `batch-habit-${idx}`,
    title: `Batch Habit ${idx}`,
    archived: false,
    order: idx,
    target_value: 1,
    created_at: '2026-01-01T00:00:00.000Z',
  }));

  hydrateHabitStore({
    user,
    habits,
    logs: {},
    dayNotes: {},
    lastActiveAt: null,
    isConfigured: true,
  });

  // 1. 50-log saveHabitLogsBatch + flushPendingWrites cycle: 0 getItem and <= 2 writes (1 removeItem)
  const batchEntries = [];
  for (let d = 0; d < 10; d++) {
    const dt = new Date(Date.UTC(2026, 11, 28 - d));
    const dateStr = dt.toISOString().slice(0, 10);
    for (const h of habits) {
      batchEntries.push({ habitId: h.id, dateStr, completed: true, value: 1 });
    }
  }
  assert.equal(batchEntries.length, 50);

  getItemCalls.length = 0;
  setItemCalls.length = 0;
  removeItemCalls.length = 0;

  await useHabitStore().saveHabitLogsBatch(batchEntries);
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));

  // No synchronous pending-key localStorage reads or writes during batch + flush
  assert.equal(getItemCalls.filter((k) => k === pendingKey).length, 0);
  assert.equal(setItemCalls.filter((k) => k === pendingKey).length, 0);
  assert.equal(removeItemCalls.filter((k) => k === pendingKey).length, 0);

  // Wait for 250ms debounce to fire -> removes pending key in a single call
  await new Promise((resolve) => setTimeout(resolve, 320));
  const pendingReads = getItemCalls.filter((k) => k === pendingKey).length;
  const pendingWritesCount =
    setItemCalls.filter((k) => k === pendingKey).length +
    removeItemCalls.filter((k) => k === pendingKey).length;
  assert.equal(pendingReads, 0, '50-log batch + flush must perform 0 pending-key getItem calls');
  assert.ok(
    pendingWritesCount <= 1,
    `expected at most 1 pending-key write/remove, got ${pendingWritesCount}`
  );
  assert.equal(storage.has(pendingKey), false, 'drained pendingWrites must remove pending key');

  // 2. Draining pendingWrites and immediately calling syncWithCloud before 250ms debounce
  //    must NOT resurrect completed writes from stale localStorage
  rejectLog = true;
  await useHabitStore().saveHabitLogsBatch([
    { habitId: habits[0].id, dateStr: '2026-12-15', completed: true, value: 1 },
    { habitId: habits[1].id, dateStr: '2026-12-15', completed: true, value: 1 },
  ]);
  await new Promise((resolve) => setImmediate(resolve));
  // Flush to storage via pagehide so stale keys exist in localStorage
  globalThis.dispatchWindowEvent('pagehide');
  assert.equal(JSON.parse(storage.get(pendingKey)).length, 2);

  // Now cloud succeeds on flush, followed IMMEDIATELY by syncWithCloud (before 250ms debounce)
  rejectLog = false;
  logWrites = 0;
  const retrySync = useHabitStore().syncWithCloud();
  await new Promise((resolve) => setImmediate(resolve));
  finishSync({
    success: true,
    isConfigured: true,
    user,
    habits,
    logs: useHabitStore().logs,
    dayNotes: {},
    syncMode: 'window',
    syncedAt: new Date().toISOString(),
  });
  await retrySync;
  assert.equal(logWrites, 1, 'pending batch should flush once during sync');
  assert.equal(storage.has(pendingKey), false, 'syncWithCloud must remove cleared pending keys');

  // Subsequent syncWithCloud immediately after must NOT re-queue completed writes
  logWrites = 0;
  const secondSync = useHabitStore().syncWithCloud();
  await new Promise((resolve) => setImmediate(resolve));
  finishSync({
    success: true,
    isConfigured: true,
    user,
    habits,
    logs: useHabitStore().logs,
    dayNotes: {},
    syncMode: 'window',
    syncedAt: new Date().toISOString(),
  });
  await secondSync;
  assert.equal(logWrites, 0, 'completed writes must never be resurrected by executeCloudSync');

  // 3. Deleting a habit with multiple pending logs removes them and persists remaining keys in 1 write
  rejectLog = true;
  rejectDeleteHabit = true;
  await useHabitStore().saveHabitLogsBatch([
    { habitId: habits[0].id, dateStr: '2026-12-10', completed: true, value: 1 },
    { habitId: habits[0].id, dateStr: '2026-12-11', completed: true, value: 1 },
    { habitId: habits[0].id, dateStr: '2026-12-12', completed: true, value: 1 },
    { habitId: habits[1].id, dateStr: '2026-12-10', completed: true, value: 1 },
  ]);
  await new Promise((resolve) => setImmediate(resolve));
  globalThis.dispatchWindowEvent('pagehide');
  assert.equal(JSON.parse(storage.get(pendingKey)).length, 4);

  getItemCalls.length = 0;
  setItemCalls.length = 0;
  removeItemCalls.length = 0;

  await useHabitStore().deleteHabit(habits[0].id);
  await new Promise((resolve) => setImmediate(resolve));
  // Trigger lifecycle flush to verify coalesced write
  globalThis.dispatchWindowEvent('pagehide');

  assert.equal(getItemCalls.filter((k) => k === pendingKey).length, 0);
  assert.equal(setItemCalls.filter((k) => k === pendingKey).length, 1);
  const remainingPending = JSON.parse(storage.get(pendingKey));
  assert.deepEqual(
    remainingPending.sort(),
    [`habit:${habits[0].id}`, `log:${habits[1].id}_2026-12-10`].sort()
  );

  // 4. Switching users via hydrateHabitStore cancels previous user's pending-key timer
  const otherUserId = '88888888-8888-4888-8888-888888888888';
  await useHabitStore().saveHabitLogsBatch([
    { habitId: habits[1].id, dateStr: '2026-12-09', completed: true, value: 1 },
  ]);
  storage.delete(pendingKey);
  setItemCalls.length = 0;

  hydrateHabitStore({
    user: {
      id: otherUserId,
      username: 'OtherUser',
      email: 'other@example.com',
      avatarUrl: null,
      provider: 'email',
    },
    habits: [],
    logs: {},
    dayNotes: {},
    lastActiveAt: null,
    isConfigured: true,
  });

  await new Promise((resolve) => setTimeout(resolve, 320));
  assert.equal(
    setItemCalls.filter((k) => k === pendingKey).length,
    0,
    'previous user pending-key timer must be cancelled on user switch'
  );
  assert.equal(storage.has(pendingKey), false);

  rejectLog = false;
  rejectDeleteHabit = false;
  clearLocalUserData();
});

test('broadcastSignOut and subscribeToSignOut coordinate cross-tab sign-out via BroadcastChannel and storage fallback without loops', async () => {
  clearLocalUserData();
  storage.clear();
  postedMessages.length = 0;
  rejectNote = true;
  activeUserId = '77777777-7777-4777-8777-777777777777';
  const user = {
    id: activeUserId,
    username: 'SignOutTester',
    email: 'signout@example.com',
    avatarUrl: null,
    provider: 'email',
  };

  let signOutCount = 0;
  const unsubscribe = subscribeToSignOut(() => {
    signOutCount++;
    clearLocalUserData();
  });

  try {
    // 1. No active user -> incoming BroadcastChannel and storage events are ignored (no redirect loop)
    receive({ data: { type: 'SIGNED_OUT', userId: activeUserId, timestamp: Date.now() } });
    globalThis.dispatchWindowEvent('storage', {
      key: SIGN_OUT_STORAGE_KEY,
      newValue: `${Date.now()}:1`,
    });
    assert.equal(signOutCount, 0);

    // 2. broadcastSignOut sends BroadcastChannel SIGNED_OUT and writes timestamped localStorage key
    setCurrentUser(user);
    broadcastSignOut();
    assert.equal(postedMessages.length, 1);
    assert.equal(postedMessages[0].type, 'SIGNED_OUT');
    assert.equal(postedMessages[0].userId, activeUserId);
    assert.equal(typeof postedMessages[0].timestamp, 'number');
    assert.ok(storage.get(SIGN_OUT_STORAGE_KEY), 'SIGN_OUT_STORAGE_KEY must be written');

    // 3. Incoming BroadcastChannel SIGNED_OUT triggers listener even with pending writes, and duplicate storage event is ignored after clearLocalUserData
    useHabitStore().saveDayNote(getTodayDateString(), 'pending note');
    receive({ data: { type: 'SIGNED_OUT', userId: activeUserId, timestamp: Date.now() } });
    assert.equal(signOutCount, 1);
    assert.equal(useHabitStore().currentUser, null);

    // Subsequent storage fallback event after user is cleared does not double-fire
    globalThis.dispatchWindowEvent('storage', {
      key: SIGN_OUT_STORAGE_KEY,
      newValue: `${Date.now()}:2`,
    });
    assert.equal(signOutCount, 1);

    // 4. Storage fallback triggers sign-out when BroadcastChannel was not received
    setCurrentUser(user);
    globalThis.dispatchWindowEvent('storage', {
      key: 'unrelated_key',
      newValue: 'ignored',
    });
    assert.equal(signOutCount, 1);

    globalThis.dispatchWindowEvent('storage', {
      key: SIGN_OUT_STORAGE_KEY,
      newValue: `${Date.now()}:3`,
    });
    assert.equal(signOutCount, 2);
    assert.equal(useHabitStore().currentUser, null);
  } finally {
    unsubscribe();
  }

  // 5. Auth errors returned from Server Actions surface in syncError and match isAuthError
  setCurrentUser(user);
  const expiredSync = useHabitStore().syncWithCloud();
  finishSync({
    success: false,
    isConfigured: true,
    error: 'Unauthorized: Valid session required.',
  });
  await expiredSync;
  assert.equal(useHabitStore().syncError, 'Unauthorized: Valid session required.');
  assert.equal(isAuthError(useHabitStore().syncError), true);

  clearLocalUserData();
  setCurrentUser(user);
  const changedAccountSync = useHabitStore().syncWithCloud();
  finishSync({
    success: true,
    isConfigured: true,
    user: { ...user, id: '88888888-8888-4888-8888-888888888888' },
    habits: [],
    logs: {},
    dayNotes: {},
  });
  await changedAccountSync;
  assert.equal(useHabitStore().syncError, 'The signed-in account changed. Please sign in again.');
  assert.equal(isAuthError(useHabitStore().syncError), true);
  assert.equal(isAuthError('Network timeout'), false);
});

test('executeCloudSync prunes orphaned logs for habits deleted elsewhere and does not re-queue them after reload', async () => {
  clearLocalUserData();
  storage.clear();
  reads = 0;
  logWrites = 0;
  rejectLog = false;
  rejectHabit = false;
  batchLogHandler = null;
  savedLogBatches.length = 0;

  activeUserId = '77777777-7777-4777-8777-777777777777';
  const user = {
    id: activeUserId,
    username: 'Pruner',
    email: 'pruner@example.com',
    avatarUrl: null,
    provider: 'email',
  };
  const keptHabit = {
    id: '77777777-7777-4777-8777-000000000001',
    title: 'Keep Me',
    category: 'fitness',
    color: '#A83B24',
    icon: 'Flame',
    type: 'boolean',
    nature: 'do',
    target_value: 1,
    frequency: 'daily',
    archived: false,
    order: 0,
    created_at: '2026-01-01T00:00:00.000Z',
  };
  const deletedHabit = {
    id: '77777777-7777-4777-8777-000000000002',
    title: 'Deleted Elsewhere',
    category: 'fitness',
    color: '#A83B24',
    icon: 'Flame',
    type: 'boolean',
    nature: 'do',
    target_value: 1,
    frequency: 'daily',
    archived: false,
    order: 1,
    created_at: '2026-01-01T00:00:00.000Z',
  };
  const today = getTodayDateString();
  const keptLogKey = `${keptHabit.id}_${today}`;
  const deletedLogKey = `${deletedHabit.id}_${today}`;

  setCurrentUser(user);
  receive({
    data: {
      type: 'SYNC_STATE',
      userId: user.id,
      habits: [keptHabit, deletedHabit],
      logs: {},
    },
  });

  // Queue both logs while offline
  rejectLog = true;
  await useHabitStore().saveHabitLogsBatch([
    { habitId: keptHabit.id, dateStr: today, completed: true, value: 1 },
    { habitId: deletedHabit.id, dateStr: today, completed: true, value: 1 },
  ]);
  await new Promise((resolve) => setImmediate(resolve));
  globalThis.dispatchWindowEvent('pagehide');
  assert.equal(useHabitStore().syncError, 'Log sync failed');
  assert.equal(JSON.parse(storage.get(`zenith_pending_keys_${user.id}`)).length, 2);

  // Server recovers, saves keptHabit log, and reports deletedHabit as missing
  rejectLog = false;
  const savedLogs = [];
  batchLogHandler = async (batch) => {
    for (const entry of batch) {
      if (entry.habit_id === keptHabit.id) savedLogs.push(entry);
    }
    return { success: true, missingHabitIds: [deletedHabit.id] };
  };

  try {
    const syncPromise = useHabitStore().syncWithCloud();
    await new Promise((resolve) => setImmediate(resolve));

    assert.equal(savedLogs.length, 1, 'valid habit log must be saved');
    assert.equal(reads, 1, 'executeCloudSync must proceed to getHabitsAndLogsAction after pruning');
    assert.equal(
      storage.get(`zenith_pending_keys_${user.id}`),
      undefined,
      'pending keys must be cleared after saving valid log and pruning orphaned log'
    );
    assert.equal(
      useHabitStore().logs[deletedLogKey],
      undefined,
      'orphaned log must be removed from in-memory globalLogs'
    );
    const cachedLogsAfterPrune = JSON.parse(storage.get(`zenith_logs_${user.id}`));
    assert.equal(
      cachedLogsAfterPrune[deletedLogKey],
      undefined,
      'orphaned log must be removed from localStorage cache'
    );
    assert.ok(cachedLogsAfterPrune[keptLogKey], 'valid log must remain in localStorage cache');

    finishSync({
      success: true,
      isConfigured: true,
      user,
      habits: [keptHabit],
      logs: { [keptLogKey]: savedLogs[0] },
      dayNotes: {},
      syncMode: 'window',
      syncedAt: new Date().toISOString(),
    });
    await syncPromise;

    assert.equal(useHabitStore().syncError, null);
    assert.equal(useHabitStore().habits.length, 1);
    assert.equal(useHabitStore().logs[deletedLogKey], undefined);

    // Reloading the page after pruning must not re-queue the deleted habit log
    hydrateHabitStore({
      user,
      habits: [keptHabit],
      logs: { [keptLogKey]: savedLogs[0] },
      dayNotes: {},
      lastActiveAt: null,
      isConfigured: true,
    });
    const hadPendingAfterReload = reconcileHydratedLocalData(user.id);
    assert.equal(hadPendingAfterReload, false);
    assert.equal(storage.get(`zenith_pending_keys_${user.id}`), undefined);
    assert.equal(useHabitStore().logs[deletedLogKey], undefined);
  } finally {
    batchLogHandler = null;
  }
});

test('failed offline habit creation holds dependent logs and browser online event flushes both and clears syncError', async () => {
  clearLocalUserData();
  storage.clear();
  reads = 0;
  logWrites = 0;
  savedHabits.length = 0;
  savedLogBatches.length = 0;
  rejectLog = false;
  rejectHabit = true;
  batchLogHandler = null;

  activeUserId = '88888888-8888-4888-8888-888888888888';
  const user = {
    id: activeUserId,
    username: 'OfflineCreator',
    email: 'offline@example.com',
    avatarUrl: null,
    provider: 'email',
  };

  initGlobalSyncCoordinator();
  setCurrentUser(user);

  const today = getTodayDateString();
  const created = await useHabitStore().addHabit({
    title: 'Offline Habit',
    description: 'Created while offline',
    category: 'mindfulness',
    color: '#A83B24',
    icon: 'Flame',
    type: 'boolean',
    nature: 'do',
    target_value: 1,
    frequency: 'daily',
  });
  assert.ok(created);

  await useHabitStore().toggleHabit(created.id, today, true, 1);
  await new Promise((resolve) => setImmediate(resolve));

  // Habit creation failed offline -> dependent log must NOT have been sent to saveHabitLogsBatchAction
  assert.equal(savedHabits.length, 0);
  assert.equal(
    logWrites,
    0,
    'dependent log must not be sent while its parent habit write is still pending'
  );
  assert.equal(useHabitStore().syncError, 'Habit save failed');
  globalThis.dispatchWindowEvent('pagehide');

  const pendingKeys = JSON.parse(storage.get(`zenith_pending_keys_${user.id}`));
  assert.ok(pendingKeys.includes(`habit:${created.id}`));
  assert.ok(pendingKeys.includes(`log:${created.id}_${today}`));

  // Connectivity returns -> dispatch browser online event
  rejectHabit = false;
  const callOrder = [];
  habitSaveHandler = (habit) => {
    callOrder.push(`habit:${habit.id}`);
  };
  batchLogHandler = async (batch) => {
    for (const entry of batch) {
      callOrder.push(`log:${entry.habit_id}_${entry.date}`);
    }
    return { success: true, missingHabitIds: [] };
  };

  try {
    globalThis.dispatchWindowEvent('online');
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));

    assert.equal(savedHabits.length, 1);
    assert.equal(savedHabits[0].id, created.id);
    assert.equal(logWrites, 1);
    assert.deepEqual(callOrder, [`habit:${created.id}`, `log:${created.id}_${today}`]);
    assert.equal(reads, 1, 'online event must trigger executeCloudSync and pull server state');

    const logKey = `${created.id}_${today}`;
    finishSync({
      success: true,
      isConfigured: true,
      user,
      habits: [created],
      logs: { [logKey]: useHabitStore().logs[logKey] },
      dayNotes: {},
      syncMode: 'window',
      syncedAt: new Date().toISOString(),
    });
    await new Promise((resolve) => setImmediate(resolve));

    assert.equal(useHabitStore().syncError, null);
    assert.equal(storage.get(`zenith_pending_keys_${user.id}`), undefined);
  } finally {
    habitSaveHandler = null;
    batchLogHandler = null;
  }
});
