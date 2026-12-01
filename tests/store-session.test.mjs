import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

let receive;
let finishSync;
let reads = 0;
let writes = 0;
let tabUserId = 'account-a';
let note = '';
let rejectNote = true;
const storage = new Map();
globalThis.window = globalThis;
globalThis.BroadcastChannel = class {
  set onmessage(handler) { receive = handler; }
};
globalThis.localStorage = {
  getItem: key => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: key => storage.delete(key),
};
globalThis.sessionStorage = {
  getItem: key => key === 'zenith_session_unlocked' ? 'true' : tabUserId,
};
globalThis.getTestHabits = expectedUser => {
  reads++;
  assert.equal(expectedUser, tabUserId);
  return new Promise((resolve) => { finishSync = resolve; });
};
globalThis.writeTestNote = async (date, value, expectedUser) => {
  writes++;
  assert.match(date, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(expectedUser, tabUserId);
  if (rejectNote) return { success: false, error: 'Cloud unavailable' };
  note = value;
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
        url: 'data:text/javascript,export const getHabitsAndLogsAction = globalThis.getTestHabits; export const saveHabitAction = () => {}, deleteHabitAction = () => {}, saveHabitLogAction = () => {}, reorderHabitsAction = () => {}, saveDayNoteAction = globalThis.writeTestNote;',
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

const { useHabitStore, setCurrentUser, clearLocalUserData, loadLocalDataFromStorage } = await import('../src/lib/store.ts');
const { getTodayDateString } = await import('../src/lib/utils/date.ts');
const { OWNER_USER_ID } = await import('../src/lib/types.ts');
const { openVaultCache, closeVaultCache, readVaultField, saveVaultFields } = await import('../src/lib/utils/vault-cache.ts');
const key = 'ab'.repeat(32);

test('habit store isolates accounts, deduplicates reads, and retries failed note writes', async () => {
  const user = { id: 'account-a', username: 'A', role: 'member' };
  const habit = { id: 'habit-a', title: 'Private habit' };
  setCurrentUser(user);
  await openVaultCache(user.id, key);
  assert.deepEqual(loadLocalDataFromStorage('account-b').habits, []);
  receive({ data: { type: 'SYNC_STATE', userId: 'account-b', habits: [{ id: 'habit-b' }] } });
  assert.deepEqual(useHabitStore().habits, []);
  receive({ data: { type: 'SYNC_STATE', userId: user.id, habits: [habit] } });
  assert.deepEqual(useHabitStore().habits, [habit]);

  const syncing = useHabitStore().syncWithCloud();
  const secondSync = useHabitStore().syncWithCloud();
  assert.equal(reads, 1);
  clearLocalUserData();
  finishSync({ success: true, isConfigured: true, user, habits: [habit] });
  await Promise.all([syncing, secondSync]);
  assert.equal(useHabitStore().currentUser, null);
  assert.deepEqual(useHabitStore().habits, []);

  setCurrentUser(user);
  await openVaultCache(user.id, key);
  const date = getTodayDateString();
  const oldSessionSave = useHabitStore().saveDayNote;
  oldSessionSave(date, 'draft');
  await useHabitStore().syncWithCloud();
  assert.equal(reads, 1);
  assert.equal(useHabitStore().dayNotes[date], 'draft');
  assert.equal(useHabitStore().syncError, 'Cloud unavailable');
  assert.equal(JSON.parse(readVaultField(user.id, 'notes'))[date], 'draft');
  assert.equal(storage.has('zenith_day_notes_account-a'), false);

  rejectNote = false;
  const retry = useHabitStore().syncWithCloud();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(writes, 2);
  assert.equal(note, 'draft');
  assert.equal(reads, 2);
  finishSync({ success: true, isConfigured: true, user, dayNotes: { [date]: note } });
  await retry;
  assert.equal(useHabitStore().syncError, null);
  assert.equal(useHabitStore().dayNotes[date], 'draft');

  tabUserId = 'account-b';
  setCurrentUser({ id: tabUserId, username: 'B', role: 'member' });
  oldSessionSave(date, 'stale draft');
  assert.equal(useHabitStore().dayNotes[date], undefined);
  assert.equal(writes, 2);

  storage.set('zenith_habits_owner', JSON.stringify([habit]));
  assert.deepEqual(loadLocalDataFromStorage(tabUserId).habits, []);
  tabUserId = OWNER_USER_ID;
  setCurrentUser({ id: tabUserId, username: 'Owner', role: 'owner' });
  await openVaultCache(tabUserId, key);
  assert.deepEqual(loadLocalDataFromStorage(tabUserId).habits, [habit]);
});

test('locking clears vault access and preserves encrypted local data and unsynced changes', async () => {
  clearLocalUserData();
  storage.clear();
  tabUserId = 'vault-user';
  const user = { id: tabUserId, username: 'Vault', role: 'member' };
  const oldHabits = `zenith_habits_${user.id}`;
  const oldProjects = `zenith_projects_v1_${user.id}`;
  const encrypted = `zenith_encrypted_cache_v1_${user.id}`;
  const habit = { id: 'habit-vault', title: 'Private habit' };
  const board = { projects: [{ title: 'Private project' }] };
  storage.set(oldHabits, JSON.stringify([habit]));
  storage.set(oldProjects, JSON.stringify(board));
  storage.set('zenith_habits_another-user', 'Other user cache');

  setCurrentUser(user);
  await openVaultCache(user.id, key);
  assert.equal(storage.has(oldHabits), false);
  assert.equal(storage.has(oldProjects), false);
  assert.equal(storage.get('zenith_habits_another-user'), 'Other user cache');
  assert.deepEqual(loadLocalDataFromStorage(user.id).habits, [habit]);
  assert.deepEqual(JSON.parse(readVaultField(user.id, 'projects')), board);

  rejectNote = true;
  const date = getTodayDateString();
  useHabitStore().saveDayNote(date, 'unsynced draft');
  await useHabitStore().syncWithCloud();
  await saveVaultFields(user.id, {});
  clearLocalUserData();

  assert.equal(readVaultField(user.id, 'notes'), null);
  assert.equal(readVaultField(user.id, 'projects'), null);
  assert.doesNotMatch(storage.get(encrypted), /Private habit|Private project|unsynced draft/);
  const originalCiphertext = storage.get(encrypted);
  const rotatedKey = 'cd'.repeat(32);
  assert.equal(await openVaultCache(user.id, rotatedKey), 'recovered');
  assert.equal(readVaultField(user.id, 'notes'), null);
  await saveVaultFields(user.id, { notes: JSON.stringify({ [date]: 'new-key draft' }) });
  assert.equal(storage.get(encrypted), originalCiphertext);
  closeVaultCache();
  assert.equal(await openVaultCache(user.id, rotatedKey), 'recovered');
  assert.equal(JSON.parse(readVaultField(user.id, 'notes'))[date], 'new-key draft');

  setCurrentUser(user);
  await openVaultCache(user.id, key);
  const loaded = loadLocalDataFromStorage(user.id);
  assert.equal(loaded.dayNotes[date], 'unsynced draft');
  assert.deepEqual(loaded.habits, [habit]);
  assert.ok(JSON.parse(readVaultField(user.id, 'pending')).includes(`note:${date}`));
  closeVaultCache();
});

test('a malformed encrypted cache opens a separate cache and preserves the original bytes', async () => {
  const userId = 'damaged-cache-user';
  const primary = `zenith_encrypted_cache_v1_${userId}`;
  storage.set(primary, 'malformed');
  assert.equal(await openVaultCache(userId, key), 'recovered');
  assert.equal(readVaultField(userId, 'projects'), null);
  await saveVaultFields(userId, { projects: 'new project draft' });
  assert.equal(storage.get(primary), 'malformed');
  assert.ok([...storage.keys()].some((entry) => entry.startsWith(`${primary}_recovery_`)));
  closeVaultCache();
});

test('authenticated data can still load when the browser denies local storage', async () => {
  const userId = 'denied-storage-user';
  const browserStorage = globalThis.localStorage;
  globalThis.localStorage = {
    getItem() { throw new DOMException('Storage denied', 'SecurityError'); },
  };
  try {
    tabUserId = userId;
    const user = { id: userId, username: 'Cloud', role: 'member' };
    setCurrentUser(user);
    assert.equal(await openVaultCache(userId, key), 'memory-only');
    assert.equal(readVaultField(userId, 'notes'), null);
    const date = getTodayDateString();
    const sync = useHabitStore().syncWithCloud();
    finishSync({ success: true, isConfigured: true, user, dayNotes: { [date]: 'Cloud note' } });
    await sync;
    assert.equal(useHabitStore().syncError, null);
    assert.equal(useHabitStore().dayNotes[date], 'Cloud note');
    assert.equal(JSON.parse(readVaultField(userId, 'notes'))[date], 'Cloud note');
  } finally {
    clearLocalUserData();
    globalThis.localStorage = browserStorage;
  }
});
