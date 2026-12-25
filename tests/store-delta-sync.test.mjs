import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

const storage = new Map();
let setItemCalls = [];
const syncCalls = [];
let nextSyncResponse = null;

globalThis.window = globalThis;
globalThis.BroadcastChannel = class {
  postMessage() {}
};
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => {
    setItemCalls.push([key, value]);
    storage.set(key, value);
  },
  removeItem: (key) => storage.delete(key),
};
globalThis.getDeltaTestHabits = async (expectedUser, options) => {
  syncCalls.push({ expectedUser, options });
  return nextSyncResponse;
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
        url: 'data:text/javascript,export const getHabitsAndLogsAction = globalThis.getDeltaTestHabits; export const saveHabitAction = () => {}, deleteHabitAction = () => {}, saveHabitLogAction = () => {}, reorderHabitsAction = () => {}, saveDayNoteAction = () => {};',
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

const { useHabitStore, setCurrentUser, clearLocalUserData, loadLocalDataFromStorage } =
  await import('../src/lib/store.ts');
const { getTodayDateString } = await import('../src/lib/utils/date.ts');

test('store passes logsSince on subsequent syncs, merges deltas, prunes stale logs, and skips localStorage writes on empty deltas', async () => {
  clearLocalUserData();
  storage.clear();
  syncCalls.length = 0;
  setItemCalls = [];

  const userA = {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    username: 'DeltaUser',
    email: 'delta@example.com',
    avatarUrl: null,
    provider: 'email',
  };
  const userB = {
    id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    username: 'OtherUser',
    email: 'other@example.com',
    avatarUrl: null,
    provider: 'email',
  };

  const today = getTodayDateString();
  const expiredDate = '2024-01-01';
  const habit1 = { id: 'habit-1', title: 'Read', archived: false, order: 0 };
  const habit2 = { id: 'habit-2', title: 'Run', archived: false, order: 1 };

  const log1 = {
    id: 'log-1',
    habit_id: 'habit-1',
    date: today,
    completed: true,
    value: 1,
    created_at: '2026-12-25T08:00:00.000Z',
    updated_at: '2026-12-25T08:00:00.000Z',
  };
  const log2 = {
    id: 'log-2',
    habit_id: 'habit-2',
    date: today,
    completed: true,
    value: 1,
    created_at: '2026-12-25T08:00:00.000Z',
    updated_at: '2026-12-25T08:00:00.000Z',
  };
  const expiredLog = {
    id: 'log-expired',
    habit_id: 'habit-1',
    date: expiredDate,
    completed: true,
    value: 1,
    created_at: '2024-01-01T08:00:00.000Z',
    updated_at: '2024-01-01T08:00:00.000Z',
  };

  // 1. First sync: no cursor sent, hydrates full logs and persists cursor
  setCurrentUser(userA);
  nextSyncResponse = {
    success: true,
    isConfigured: true,
    user: userA,
    habits: [habit1, habit2],
    logs: {
      [`habit-1_${today}`]: log1,
      [`habit-2_${today}`]: log2,
      [`habit-1_${expiredDate}`]: expiredLog,
    },
    logsMode: 'full',
    logsCursor: '2026-12-25T10:00:00.000Z',
    dayNotes: {},
  };
  await useHabitStore().syncWithCloud();

  assert.equal(syncCalls.length, 1);
  assert.equal(syncCalls[0].options, undefined);
  assert.equal(storage.get(`zenith_logs_sync_cursor_${userA.id}`), '2026-12-25T10:00:00.000Z');
  assert.equal(Object.keys(useHabitStore().logs).length, 3);

  // 2. Second sync (delta): passes logsSince, merges updated log, prunes deleted/archived habit-2 and expired log
  const updatedLog1 = {
    ...log1,
    value: 5,
    updated_at: '2026-12-25T10:05:00.000Z',
  };
  nextSyncResponse = {
    success: true,
    isConfigured: true,
    user: userA,
    habits: [habit1], // habit-2 archived or deleted on another device
    logs: {
      [`habit-1_${today}`]: updatedLog1,
    },
    logsMode: 'delta',
    logsCursor: '2026-12-25T10:05:00.000Z',
    dayNotes: {},
  };
  await useHabitStore().syncWithCloud();

  assert.equal(syncCalls.length, 2);
  assert.deepEqual(syncCalls[1].options, { logsSince: '2026-12-25T10:00:00.000Z' });
  assert.deepEqual(useHabitStore().logs, {
    [`habit-1_${today}`]: updatedLog1,
  });
  assert.equal(storage.get(`zenith_logs_sync_cursor_${userA.id}`), '2026-12-25T10:05:00.000Z');

  // 3. Third sync (empty delta): passes new cursor and skips redundant localStorage writes
  setItemCalls = [];
  nextSyncResponse = {
    success: true,
    isConfigured: true,
    user: userA,
    habits: [habit1],
    logs: {},
    logsMode: 'delta',
    logsCursor: '2026-12-25T10:06:00.000Z',
    dayNotes: {},
  };
  await useHabitStore().syncWithCloud(true);

  assert.equal(syncCalls.length, 3);
  assert.deepEqual(syncCalls[2].options, { logsSince: '2026-12-25T10:05:00.000Z' });
  assert.equal(setItemCalls.length, 0, 'empty delta sync must not write to localStorage');

  // 4. Reload simulation via loadLocalDataFromStorage restores persisted cursor
  // Simulate in-memory reset without purging vault cache by switching userB -> userA
  // First verify sign-out (clearLocalUserData) purges userA cursor
  clearLocalUserData();
  assert.equal(
    storage.has(`zenith_logs_sync_cursor_${userA.id}`),
    false,
    'clearLocalUserData must purge per-user sync cursor'
  );

  // Seed userA localStorage to verify reload hydration uses stored cursor
  storage.set(`zenith_habits_${userA.id}`, JSON.stringify([habit1]));
  storage.set(`zenith_logs_${userA.id}`, JSON.stringify({ [`habit-1_${today}`]: updatedLog1 }));
  storage.set(`zenith_logs_sync_cursor_${userA.id}`, '2026-12-25T10:05:00.000Z');
  setCurrentUser(userA);
  loadLocalDataFromStorage(userA.id);

  nextSyncResponse = {
    success: true,
    isConfigured: true,
    user: userA,
    habits: [habit1],
    logs: {},
    logsMode: 'delta',
    logsCursor: '2026-12-25T10:07:00.000Z',
    dayNotes: {},
  };
  await useHabitStore().syncWithCloud();
  assert.deepEqual(syncCalls[3].options, { logsSince: '2026-12-25T10:05:00.000Z' });

  // 5. Switching accounts resets in-memory cursor so userB starts with a full sync
  setCurrentUser(userB);
  nextSyncResponse = {
    success: true,
    isConfigured: true,
    user: userB,
    habits: [],
    logs: {},
    logsMode: 'full',
    logsCursor: '2026-12-25T10:08:00.000Z',
    dayNotes: {},
  };
  await useHabitStore().syncWithCloud();
  assert.equal(
    syncCalls[4].options,
    undefined,
    'account switch must reset cursor and run full sync'
  );
});
