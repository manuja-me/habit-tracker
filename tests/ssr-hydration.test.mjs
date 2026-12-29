import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test from 'node:test';

const storage = new Map();
let readCalls = 0;
let logWriteCalls = 0;
let noteWriteCalls = 0;
const callOrder = [];
let proxyGetUserCalls = 0;
let proxyAuthUser = null;

globalThis.window = globalThis;
globalThis.BroadcastChannel = class {
  postMessage() {}
};
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
};

globalThis.__ssrTestHooks = {
  getHabitsAndLogsAction: async (expectedUser) => {
    readCalls++;
    callOrder.push(`read:${expectedUser}`);
    return {
      success: true,
      isConfigured: true,
      user: {
        id: expectedUser,
        username: 'Alex',
        email: 'alex@example.com',
        avatarUrl: null,
        provider: 'email',
      },
      habits: [],
      logs: {},
      dayNotes: {},
      lastActiveAt: null,
    };
  },
  saveHabitLogAction: async (log) => {
    logWriteCalls++;
    callOrder.push(`write-log:${log.habit_id}_${log.date}:${log.completed}`);
    return { success: true };
  },
  saveDayNoteAction: async (date, content) => {
    noteWriteCalls++;
    callOrder.push(`write-note:${date}:${content}`);
    return { success: true };
  },
  createServerClient: () => ({
    auth: {
      getUser: async () => {
        proxyGetUserCalls++;
        return { data: { user: proxyAuthUser }, error: null };
      },
    },
  }),
};

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'react') {
      return {
        url: 'data:text/javascript,export const useEffect = () => {}, useCallback = fn => fn, useSyncExternalStore = (subscribe, snapshot, serverSnapshot) => globalThis.__ssrTestHooks.useSyncExternalStore ? globalThis.__ssrTestHooks.useSyncExternalStore(subscribe, snapshot, serverSnapshot) : snapshot();',
        shortCircuit: true,
      };
    }
    if (specifier === './server/actions') {
      return {
        url: 'data:text/javascript,export const getHabitsAndLogsAction = (...a) => globalThis.__ssrTestHooks.getHabitsAndLogsAction(...a); export const getHistoricalHabitLogsAction = async () => ({ success: true, isConfigured: true, logs: {} }); export const saveHabitAction = async () => ({ success: true }), deleteHabitAction = async () => ({ success: true }), saveHabitLogAction = (...a) => globalThis.__ssrTestHooks.saveHabitLogAction(...a), saveHabitLogsBatchAction = async (logs) => { for (const l of logs) await globalThis.__ssrTestHooks.saveHabitLogAction(l); return { success: true }; }, reorderHabitsAction = async () => ({ success: true }), saveDayNoteAction = (...a) => globalThis.__ssrTestHooks.saveDayNoteAction(...a);',
        shortCircuit: true,
      };
    }
    if (specifier === '@supabase/ssr') {
      return {
        url: 'data:text/javascript,export const createServerClient = (...a) => globalThis.__ssrTestHooks.createServerClient(...a);',
        shortCircuit: true,
      };
    }
    if (specifier === 'next/server') {
      return nextResolve('next/server.js', context);
    }
    if (specifier.startsWith('@/')) {
      return nextResolve(new URL(`../src/${specifier.slice(2)}.ts`, import.meta.url).href, context);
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
  hydrateHabitStore,
  reconcileHydratedLocalData,
  clearLocalUserData,
  createHabitStoreSnapshot,
} = await import('../src/lib/store.ts');
const { getTodayDateString } = await import('../src/lib/utils/date.ts');
const { useIsHydrated } = await import('../src/lib/hooks/useIsHydrated.ts');
const { proxy } = await import('../src/proxy.ts');
const { NextRequest } = await import('next/server');

const USER_ID = '11111111-1111-4111-8111-111111111111';
const HABIT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

test('SSR initial hydration seeds store without firing getHabitsAndLogsAction on mount', () => {
  clearLocalUserData();
  storage.clear();
  readCalls = 0;
  logWriteCalls = 0;
  noteWriteCalls = 0;
  callOrder.length = 0;

  const today = getTodayDateString();
  const initialData = {
    user: {
      id: USER_ID,
      username: 'Alex',
      email: 'alex@example.com',
      avatarUrl: null,
      provider: 'email',
    },
    habits: [
      {
        id: HABIT_ID,
        title: 'Morning Run',
        category: 'fitness',
        color: '#A83B24',
        icon: 'Flame',
        type: 'boolean',
        target_value: 1,
        frequency: 'daily',
        archived: false,
        order: 0,
        created_at: '2026-01-01T00:00:00.000Z',
      },
    ],
    logs: {},
    dayNotes: { [today]: 'Server note' },
    lastActiveAt: '2026-12-25T10:00:00.000Z',
    isConfigured: true,
  };

  const serverSnapshot = createHabitStoreSnapshot(initialData);
  assert.equal(serverSnapshot.habits.length, 1);
  assert.equal(serverSnapshot.isInitialSyncDone, true);
  assert.equal(serverSnapshot.isLoading, false);

  hydrateHabitStore(initialData);
  const hadPending = reconcileHydratedLocalData(USER_ID);

  assert.equal(hadPending, false);
  assert.equal(readCalls, 0, 'must not call getHabitsAndLogsAction when hydrated without pending');

  const store = useHabitStore();
  assert.equal(store.currentUser?.id, USER_ID);
  assert.equal(store.habits.length, 1);
  assert.equal(store.habits[0].title, 'Morning Run');
  assert.equal(store.dayNotes[today], 'Server note');
  assert.equal(store.isInitialSyncDone, true);
  assert.equal(store.isLoading, false);
  assert.equal(storage.get('zenith_last_user_id'), USER_ID);
  assert.equal(JSON.parse(storage.get(`zenith_habits_${USER_ID}`)).length, 1);
});

test('reconcileHydratedLocalData preserves pending local edits and flushes them before server sync', async () => {
  clearLocalUserData();
  storage.clear();
  readCalls = 0;
  logWriteCalls = 0;
  noteWriteCalls = 0;
  callOrder.length = 0;

  const today = getTodayDateString();
  const logKey = `${HABIT_ID}_${today}`;

  const habit = {
    id: HABIT_ID,
    title: 'Morning Run',
    category: 'fitness',
    color: '#A83B24',
    icon: 'Flame',
    type: 'boolean',
    target_value: 1,
    frequency: 'daily',
    archived: false,
    order: 0,
    created_at: '2026-01-01T00:00:00.000Z',
  };

  // Simulate unsynced offline edits saved in localStorage before reload
  storage.set(`zenith_habits_${USER_ID}`, JSON.stringify([habit]));
  storage.set(
    `zenith_logs_${USER_ID}`,
    JSON.stringify({
      [logKey]: {
        id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
        habit_id: HABIT_ID,
        date: today,
        completed: true,
        value: 1,
        created_at: '2026-12-25T08:00:00.000Z',
        updated_at: '2026-12-25T08:00:00.000Z',
      },
    })
  );
  storage.set(`zenith_day_notes_${USER_ID}`, JSON.stringify({ [today]: 'Offline unsynced note' }));
  storage.set(`zenith_pending_keys_${USER_ID}`, JSON.stringify([`log:${logKey}`, `note:${today}`]));

  // Server responds with older state (habit uncompleted, older day note)
  hydrateHabitStore({
    user: {
      id: USER_ID,
      username: 'Alex',
      email: 'alex@example.com',
      avatarUrl: null,
      provider: 'email',
    },
    habits: [habit],
    logs: {},
    dayNotes: { [today]: 'Stale server note' },
    lastActiveAt: null,
    isConfigured: true,
  });

  const hadPending = reconcileHydratedLocalData(USER_ID);
  assert.equal(hadPending, true);

  // Pending local edits must be preserved immediately in store state
  const storeAfterReconcile = useHabitStore();
  assert.equal(storeAfterReconcile.logs[logKey]?.completed, true);
  assert.equal(storeAfterReconcile.dayNotes[today], 'Offline unsynced note');

  // Allow background flush + reconciliation sync to finish
  await new Promise((resolve) => setTimeout(resolve, 25));

  assert.equal(logWriteCalls, 1);
  assert.equal(noteWriteCalls, 1);
  assert.equal(readCalls, 1);
  const readIndex = callOrder.findIndex((entry) => entry.startsWith('read:'));
  const logIndex = callOrder.findIndex((entry) => entry.startsWith('write-log:'));
  const noteIndex = callOrder.findIndex((entry) => entry.startsWith('write-note:'));
  assert.ok(logIndex >= 0 && logIndex < readIndex, 'pending log must flush before server read');
  assert.ok(noteIndex >= 0 && noteIndex < readIndex, 'pending note must flush before server read');
});

test('proxy skips supabase.auth.getUser() for Server Action next-action requests while guarding GET navigation', async () => {
  const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const prevKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://127.0.0.1:54321';
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'test-anon-key';

  try {
    // 1. Server Action POST with next-action header must skip getUser()
    proxyGetUserCalls = 0;
    proxyAuthUser = null;
    const actionReq = new NextRequest('http://127.0.0.1:3000/', {
      method: 'POST',
      headers: { 'next-action': 'deadbeef1234' },
    });
    const actionRes = await proxy(actionReq);
    assert.equal(proxyGetUserCalls, 0, 'proxy must skip getUser() when next-action header is set');
    assert.equal(actionRes.status, 200);
    assert.ok(actionRes.headers.get('Content-Security-Policy'));
    assert.equal(actionRes.headers.get('X-Content-Type-Options'), 'nosniff');

    // 2. Unauthenticated GET / must still call getUser() and redirect to /login
    proxyGetUserCalls = 0;
    proxyAuthUser = null;
    const unauthGet = new NextRequest('http://127.0.0.1:3000/', { method: 'GET' });
    const unauthRes = await proxy(unauthGet);
    assert.equal(proxyGetUserCalls, 1, 'proxy must call getUser() on GET /');
    assert.equal(unauthRes.status, 307);
    assert.equal(new URL(unauthRes.headers.get('location')).pathname, '/login');

    // 3. Authenticated GET /login must still call getUser() and redirect to /
    proxyGetUserCalls = 0;
    proxyAuthUser = { id: USER_ID };
    const authLoginGet = new NextRequest('http://127.0.0.1:3000/login', {
      method: 'GET',
      headers: { cookie: 'sb-test-auth-token=session-token' },
    });
    const authLoginRes = await proxy(authLoginGet);
    assert.equal(proxyGetUserCalls, 1, 'proxy must call getUser() on GET /login');
    assert.equal(authLoginRes.status, 307);
    assert.equal(new URL(authLoginRes.headers.get('location')).pathname, '/');
  } finally {
    if (prevUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = prevUrl;
    if (prevKey === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    else process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = prevKey;
  }
});

test('root page is a Server Component and LoadingScreen uses CSS animation instead of setInterval', () => {
  const pageSource = readFileSync(new URL('../src/app/(app)/page.tsx', import.meta.url), 'utf8');
  const loadingSource = readFileSync(
    new URL('../src/components/LoadingScreen.tsx', import.meta.url),
    'utf8'
  );

  assert.equal(
    pageSource.includes("'use client'") || pageSource.includes('"use client"'),
    false,
    'src/app/page.tsx must be a Server Component'
  );
  assert.ok(pageSource.includes("redirect('/login')"), 'src/app/page.tsx must redirect to /login');
  assert.equal(
    loadingSource.includes('setInterval'),
    false,
    'LoadingScreen.tsx must not use setInterval'
  );
  assert.ok(
    loadingSource.includes('animate-loading-bar'),
    'LoadingScreen.tsx must use lightweight CSS animation'
  );
});

test('useIsHydrated returns true for client snapshots and false for server snapshots', () => {
  const hookSource = readFileSync(
    new URL('../src/lib/hooks/useIsHydrated.ts', import.meta.url),
    'utf8'
  );
  assert.ok(
    hookSource.startsWith("'use client';"),
    'src/lib/hooks/useIsHydrated.ts must start with the use client directive'
  );

  try {
    let unsubscribeResult;
    globalThis.__ssrTestHooks.useSyncExternalStore = (subscribe, getSnapshot) => {
      unsubscribeResult = subscribe(() => {});
      return getSnapshot();
    };
    assert.equal(useIsHydrated(), true, 'client snapshot must return true');
    assert.equal(typeof unsubscribeResult, 'function', 'subscribe must return an unsubscribe fn');
    unsubscribeResult();

    globalThis.__ssrTestHooks.useSyncExternalStore = (
      _subscribe,
      _getSnapshot,
      getServerSnapshot
    ) => getServerSnapshot();
    assert.equal(useIsHydrated(), false, 'server snapshot must return false');
  } finally {
    globalThis.__ssrTestHooks.useSyncExternalStore = undefined;
  }
});
