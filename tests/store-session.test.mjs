import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

let receive;
let finishSync;
let reads = 0;
let writes = 0;
let activeUserId = '11111111-1111-4111-8111-111111111111';
let note = '';
let rejectNote = true;
let savedLog = null;
let logWrites = 0;
let rejectLog = false;
const storage = new Map();

globalThis.window = globalThis;
globalThis.BroadcastChannel = class {
  set onmessage(handler) {
    receive = handler;
  }
  postMessage() {}
};
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
};
globalThis.getTestHabits = (expectedUser) => {
  reads++;
  assert.equal(expectedUser, activeUserId);
  return new Promise((resolve) => {
    finishSync = resolve;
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
  if (rejectLog) return { success: false, error: 'Log sync failed' };
  savedLog = log;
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
        url: 'data:text/javascript,export const getHabitsAndLogsAction = globalThis.getTestHabits; export const saveHabitAction = () => {}, deleteHabitAction = () => {}, saveHabitLogAction = globalThis.writeTestLog, reorderHabitsAction = () => {}, saveDayNoteAction = globalThis.writeTestNote;',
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

  // Eligible date (today) saves optimistically to memory + localStorage and queues cloud write
  await useHabitStore().toggleHabit(habit.id, today, false, 0, 'skipped');
  const key = `${habit.id}_${today}`;
  assert.equal(useHabitStore().logs[key]?.status, 'skipped');
  assert.equal(useHabitStore().logs[key]?.completed, false);
  assert.equal(useHabitStore().logs[key]?.value, 0);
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
