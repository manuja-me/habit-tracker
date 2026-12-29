import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test from 'node:test';

const storage = new Map();
const windowListeners = new Map();
const documentListeners = new Map();
const swMessages = [];
const deletedCaches = [];
let receiveBroadcast = null;

let reads = 0;
let batchLogCalls = 0;
let singleLogCalls = 0;
let noteCalls = 0;
let nextBatchLogResult = () => ({ success: true });
let nextSingleLogResult = () => ({ success: true });
let nextNoteResult = () => ({ success: true });
let nextSyncResult = () => ({
  success: true,
  isConfigured: true,
  habits: [],
  logs: {},
  dayNotes: {},
  user: null,
});

globalThis.window = globalThis;
globalThis.addEventListener = (event, handler) => {
  if (!windowListeners.has(event)) windowListeners.set(event, []);
  windowListeners.get(event).push(handler);
};
globalThis.dispatchWindowEvent = (event) => {
  for (const handler of windowListeners.get(event) || []) handler();
};
globalThis.document = {
  visibilityState: 'visible',
  addEventListener: (event, handler) => {
    if (!documentListeners.has(event)) documentListeners.set(event, []);
    documentListeners.get(event).push(handler);
  },
};
globalThis.BroadcastChannel = class {
  set onmessage(handler) {
    receiveBroadcast = handler;
  }
  postMessage() {}
};
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
};
globalThis.caches = {
  open: async () => ({
    delete: async () => true,
  }),
  delete: async (name) => {
    deletedCaches.push(name);
    return true;
  },
};

let mockNavigatorOnline = true;
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: {
    get onLine() {
      return mockNavigatorOnline;
    },
    serviceWorker: {
      controller: {
        postMessage: (msg) => swMessages.push(msg),
      },
    },
  },
});

globalThis.__offlineTestActions = {
  getHabitsAndLogsAction: async (...args) => {
    reads++;
    return nextSyncResult(...args);
  },
  saveHabitLogsBatchAction: async (...args) => {
    batchLogCalls++;
    return nextBatchLogResult(...args);
  },
  saveHabitLogAction: async (...args) => {
    singleLogCalls++;
    return nextSingleLogResult(...args);
  },
  saveDayNoteAction: async (...args) => {
    noteCalls++;
    return nextNoteResult(...args);
  },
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
        url: 'data:text/javascript,export const getHabitsAndLogsAction = (...a) => globalThis.__offlineTestActions.getHabitsAndLogsAction(...a); export const getHistoricalHabitLogsAction = async () => ({ success: true, isConfigured: true, logs: {} }); export const saveHabitAction = async () => ({ success: true }); export const deleteHabitAction = async () => ({ success: true }); export const saveHabitLogAction = (...a) => globalThis.__offlineTestActions.saveHabitLogAction(...a); export const saveHabitLogsBatchAction = (...a) => globalThis.__offlineTestActions.saveHabitLogsBatchAction(...a); export const reorderHabitsAction = async () => ({ success: true }); export const saveDayNoteAction = (...a) => globalThis.__offlineTestActions.saveDayNoteAction(...a); export const savePausePeriodsAction = async () => ({ success: true, pausePeriods: [] });',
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
  hydrateHabitStore,
  reconcileHydratedLocalData,
  initGlobalSyncCoordinator,
  classifySyncError,
  flushPendingLocalPersistence,
} = await import('../src/lib/store.ts');
const { getTodayDateString } = await import('../src/lib/utils/date.ts');

async function settleAsync() {
  await new Promise((resolve) => setTimeout(resolve, 25));
}

const USER = {
  id: '77777777-7777-4777-8777-777777777777',
  username: 'Commuter',
  email: 'commuter@example.com',
  avatarUrl: null,
  provider: 'email',
};

const HABIT_VALID = {
  id: '11111111-1111-4111-8111-111111111111',
  title: 'Morning Stretch',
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

const HABIT_DELETED_REMOTE = {
  id: '22222222-2222-4222-8222-222222222222',
  title: 'Old Deleted Habit',
  category: 'health',
  color: '#2B5B84',
  icon: 'Flame',
  type: 'boolean',
  nature: 'do',
  target_value: 1,
  frequency: 'daily',
  archived: false,
  order: 1,
  created_at: '2026-01-01T00:00:00.000Z',
};

test('classifySyncError distinguishes retryable, permanent, and auth session expiry errors', () => {
  assert.equal(classifySyncError({ error: 'Unauthorized: Valid session required.' }), 'auth');
  assert.equal(
    classifySyncError({ error: 'Unauthorized: Session expired', errorKind: 'auth' }),
    'auth'
  );
  assert.equal(classifySyncError({ error: 'Habit not found.' }), 'permanent');
  assert.equal(classifySyncError({ error: 'Invalid date format.' }), 'permanent');
  assert.equal(
    classifySyncError({ error: 'The signed-in account changed. Please sign in again.' }),
    'permanent'
  );
  assert.equal(
    classifySyncError({ error: 'new row violates row-level security policy' }),
    'permanent'
  );
  assert.equal(classifySyncError({ error: 'Custom error', retryable: false }), 'permanent');
  assert.equal(classifySyncError({ error: 'Cloud unavailable' }), 'retryable');
  assert.equal(classifySyncError({ error: 'Failed to fetch' }), 'retryable');
  assert.equal(classifySyncError({ error: 'Failed to save habit log' }), 'retryable');
});

test('offline mutations queue locally and automatically flush + sync on window online event', async () => {
  clearLocalUserData();
  storage.clear();
  reads = 0;
  batchLogCalls = 0;
  noteCalls = 0;
  mockNavigatorOnline = true;
  initGlobalSyncCoordinator();

  const today = getTodayDateString();
  nextBatchLogResult = () => ({ success: true });
  nextNoteResult = () => ({ success: true });
  nextSyncResult = () => ({
    success: true,
    isConfigured: true,
    user: USER,
    habits: [HABIT_VALID],
    logs: {},
    dayNotes: { [today]: 'Train commute note' },
    syncMode: 'window',
    syncedAt: new Date().toISOString(),
  });

  setCurrentUser(USER);
  receiveBroadcast({
    data: { type: 'SYNC_STATE', userId: USER.id, habits: [HABIT_VALID], logs: {} },
  });

  // Go offline
  mockNavigatorOnline = false;
  globalThis.dispatchWindowEvent('offline');
  assert.equal(useHabitStore().isOnline, false);

  // Perform habit toggle and planner note edit while offline
  await useHabitStore().toggleHabit(HABIT_VALID.id, today, true, 1);
  useHabitStore().saveDayNote(today, 'Train commute note');
  await settleAsync();

  assert.equal(batchLogCalls, 0, 'must not call cloud log write while offline');
  assert.equal(noteCalls, 0, 'must not call cloud note write while offline');
  assert.equal(useHabitStore().pendingWriteCount, 2);
  assert.equal(useHabitStore().syncError, null, 'offline mode should not surface a syncError');
  flushPendingLocalPersistence();
  const pendingKeys = JSON.parse(storage.get(`zenith_pending_keys_${USER.id}`));
  assert.equal(pendingKeys.length, 2);

  // Come back online -> auto-flushes queued writes and runs cloud sync
  mockNavigatorOnline = true;
  globalThis.dispatchWindowEvent('online');
  await settleAsync();
  flushPendingLocalPersistence();

  assert.equal(useHabitStore().isOnline, true);
  assert.equal(batchLogCalls, 1, 'online event must auto-flush queued habit logs');
  assert.equal(noteCalls, 1, 'online event must auto-flush queued planner notes');
  assert.equal(reads, 1, 'online event must follow flush with executeCloudSync');
  assert.equal(useHabitStore().pendingWriteCount, 0);
  assert.equal(storage.has(`zenith_pending_keys_${USER.id}`), false);
});

test('permanent rejections are quarantined without blocking valid writes, executeCloudSync, or BroadcastChannel, and support retry/discard', async () => {
  clearLocalUserData();
  storage.clear();
  reads = 0;
  batchLogCalls = 0;
  singleLogCalls = 0;
  mockNavigatorOnline = true;

  const today = getTodayDateString();
  nextSyncResult = () => ({
    success: true,
    isConfigured: true,
    user: USER,
    habits: [HABIT_VALID],
    logs: {},
    dayNotes: {},
    syncMode: 'window',
    syncedAt: new Date().toISOString(),
  });

  // Batch fails permanently because HABIT_DELETED_REMOTE was deleted on another device
  nextBatchLogResult = () => ({
    success: false,
    error: 'Habit not found.',
    errorKind: 'permanent',
    retryable: false,
  });
  // Per-item fallback: HABIT_VALID succeeds, HABIT_DELETED_REMOTE fails permanently
  nextSingleLogResult = (log) => {
    if (log.habit_id === HABIT_DELETED_REMOTE.id) {
      return {
        success: false,
        error: 'Habit not found.',
        errorKind: 'permanent',
        retryable: false,
      };
    }
    return { success: true };
  };

  setCurrentUser(USER);
  receiveBroadcast({
    data: {
      type: 'SYNC_STATE',
      userId: USER.id,
      habits: [HABIT_VALID, HABIT_DELETED_REMOTE],
      logs: {},
    },
  });

  // Queue both a valid log and a log against the remotely deleted habit in one batch
  await useHabitStore().saveHabitLogsBatch([
    { habitId: HABIT_VALID.id, dateStr: today, completed: true, value: 1 },
    { habitId: HABIT_DELETED_REMOTE.id, dateStr: today, completed: true, value: 1 },
  ]);
  await settleAsync();

  assert.equal(batchLogCalls, 1);
  assert.equal(singleLogCalls, 2, 'permanent batch failure must isolate individual logs');
  assert.equal(useHabitStore().pendingWriteCount, 0, 'quarantined write must leave pendingWrites');
  flushPendingLocalPersistence();
  assert.equal(storage.has(`zenith_pending_keys_${USER.id}`), false);
  assert.equal(useHabitStore().quarantinedWrites.length, 1);
  assert.equal(useHabitStore().quarantinedWrites[0].key, `log:${HABIT_DELETED_REMOTE.id}_${today}`);
  assert.equal(useHabitStore().quarantinedWrites[0].error, 'Habit not found.');
  assert.equal(useHabitStore().syncError, null);

  // Quarantined write must NOT block executeCloudSync
  await useHabitStore().syncWithCloud();
  assert.equal(reads, 1, 'executeCloudSync must proceed when only quarantined writes exist');

  // Quarantined write must NOT block BroadcastChannel updates
  receiveBroadcast({
    data: {
      type: 'SYNC_STATE',
      userId: USER.id,
      habits: [HABIT_VALID],
      logs: {},
      dayNotes: { [today]: 'Cross-tab update' },
    },
  });
  assert.equal(useHabitStore().dayNotes[today], 'Cross-tab update');

  // Retry quarantined write succeeds when server accepts it
  nextBatchLogResult = () => ({ success: true });
  await useHabitStore().retryQuarantinedWrite(`log:${HABIT_DELETED_REMOTE.id}_${today}`);
  await settleAsync();
  assert.equal(useHabitStore().quarantinedWrites.length, 0);

  // Discard quarantined write removes it from memory and localStorage
  nextNoteResult = () => ({
    success: false,
    error: 'Invalid date format.',
    errorKind: 'permanent',
    retryable: false,
  });
  useHabitStore().saveDayNote(today, 'bad note');
  await settleAsync();
  assert.equal(useHabitStore().quarantinedWrites.length, 1);
  assert.ok(storage.has(`zenith_quarantined_writes_${USER.id}`));

  useHabitStore().discardQuarantinedWrite(`note:${today}`);
  assert.equal(useHabitStore().quarantinedWrites.length, 0);
  assert.equal(storage.has(`zenith_quarantined_writes_${USER.id}`), false);
});

test('auth session expiry preserves pending writes without quarantining and flags syncErrorKind as auth', async () => {
  clearLocalUserData();
  storage.clear();
  mockNavigatorOnline = true;

  const today = getTodayDateString();
  nextNoteResult = () => ({
    success: false,
    error: 'Unauthorized: Valid session required.',
    errorKind: 'auth',
    retryable: false,
  });

  setCurrentUser(USER);
  useHabitStore().saveDayNote(today, 'Preserve this unsynced note');
  await settleAsync();

  assert.equal(useHabitStore().syncError, 'Unauthorized: Valid session required.');
  assert.equal(useHabitStore().syncErrorKind, 'auth');
  assert.equal(useHabitStore().quarantinedWrites.length, 0, 'auth expiry must not quarantine');
  assert.equal(useHabitStore().pendingWriteCount, 1, 'auth expiry must retain pending write');
  flushPendingLocalPersistence();
  assert.deepEqual(JSON.parse(storage.get(`zenith_pending_keys_${USER.id}`)), [`note:${today}`]);
});

test('clearLocalUserData purges app shell cache and offline cold start preserves fresher localStorage', async () => {
  clearLocalUserData();
  storage.clear();
  swMessages.length = 0;
  deletedCaches.length = 0;
  mockNavigatorOnline = true;

  const today = getTodayDateString();
  nextSyncResult = () => ({
    success: true,
    isConfigured: true,
    user: USER,
    habits: [HABIT_VALID],
    logs: {},
    dayNotes: {},
    syncMode: 'window',
    syncedAt: new Date().toISOString(),
  });

  setCurrentUser(USER);
  await useHabitStore().syncWithCloud();

  // Sign out clears app shell cache via SW message and Cache Storage
  clearLocalUserData();
  await settleAsync();
  assert.ok(
    swMessages.some((m) => m?.type === 'CLEAR_APP_SHELL'),
    'clearLocalUserData must message SW to clear app shell'
  );
  assert.ok(
    deletedCaches.includes('zenith-shell-v1'),
    'clearLocalUserData must delete zenith-shell-v1 from Cache Storage'
  );

  // Offline cold start with fresher localStorage must NOT be overwritten by stale cached HTML initialData
  storage.set(`zenith_habits_${USER.id}`, JSON.stringify([HABIT_VALID]));
  storage.set(
    `zenith_logs_${USER.id}`,
    JSON.stringify({
      [`${HABIT_VALID.id}_${today}`]: {
        id: 'log-local',
        habit_id: HABIT_VALID.id,
        date: today,
        completed: true,
        value: 1,
        status: 'completed',
        created_at: '2026-12-29T08:00:00.000Z',
        updated_at: '2026-12-29T08:00:00.000Z',
      },
    })
  );
  storage.set(`zenith_day_notes_${USER.id}`, JSON.stringify({ [today]: 'Fresher local note' }));

  mockNavigatorOnline = false;
  hydrateHabitStore({
    user: USER,
    habits: [HABIT_VALID],
    logs: {},
    dayNotes: {},
    lastActiveAt: null,
    isConfigured: true,
  });
  reconcileHydratedLocalData(USER.id);

  assert.equal(useHabitStore().isOnline, false);
  assert.equal(useHabitStore().logs[`${HABIT_VALID.id}_${today}`]?.completed, true);
  assert.equal(useHabitStore().dayNotes[today], 'Fresher local note');

  mockNavigatorOnline = true;
});

test('DailyPlanner consumes shared isOnline from useHabitStore and Header renders offline badge + quarantine recovery', () => {
  const plannerSrc = readFileSync(
    new URL('../src/components/DailyPlanner.tsx', import.meta.url),
    'utf8'
  );
  const headerSrc = readFileSync(new URL('../src/components/Header.tsx', import.meta.url), 'utf8');

  assert.equal(
    plannerSrc.includes('navigator.onLine'),
    false,
    'DailyPlanner must consume shared isOnline from useHabitStore instead of reading navigator.onLine directly'
  );
  assert.ok(plannerSrc.includes('isOnline'), 'DailyPlanner must use isOnline from store');

  assert.ok(headerSrc.includes('WifiOff'), 'Header must render offline badge icon');
  assert.ok(headerSrc.includes('pendingWriteCount'), 'Header must surface pendingWriteCount');
  assert.ok(headerSrc.includes('quarantinedWrites'), 'Header must surface quarantinedWrites');
  assert.ok(
    headerSrc.includes('retryQuarantinedWrite') && headerSrc.includes('discardQuarantinedWrite'),
    'Header must provide retry and discard controls for quarantined writes'
  );
});
