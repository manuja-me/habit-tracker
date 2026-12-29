import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test from 'node:test';

const storage = new Map();
let localStorageReads = 0;
let localStorageWrites = [];
let readCalls = 0;
const readOptionsHistory = [];
let historicalReadCalls = 0;
let lastSyncOptions = undefined;
let logWriteCalls = 0;
let noteWriteCalls = 0;
const callOrder = [];
let proxyGetClaimsCalls = 0;
let proxyAuthUser = null;
let nextGetHabitsResponse = null;
let mockServerSupabase = null;

globalThis.window = globalThis;
globalThis.BroadcastChannel = class {
  postMessage() {}
};
globalThis.localStorage = {
  getItem: (key) => {
    localStorageReads++;
    return storage.get(key) ?? null;
  },
  setItem: (key, value) => {
    localStorageWrites.push([key, value]);
    storage.set(key, value);
  },
  removeItem: (key) => storage.delete(key),
};

globalThis.__ssrTestHooks = {
  getHabitsAndLogsAction: async (expectedUser, options) => {
    readCalls++;
    readOptionsHistory.push(options);
    lastSyncOptions = options;
    callOrder.push(`read:${expectedUser}`);
    if (nextGetHabitsResponse) {
      return typeof nextGetHabitsResponse === 'function'
        ? nextGetHabitsResponse(expectedUser, options)
        : nextGetHabitsResponse;
    }
    const isDelta = Boolean(options?.sinceUpdatedAt);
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
      syncMode: isDelta ? 'delta' : 'window',
      syncedAt: new Date().toISOString(),
    };
  },
  getHistoricalHabitLogsAction: async () => {
    historicalReadCalls++;
    return { success: true, isConfigured: true, logs: {} };
  },
  createServerSupabaseClient: async () => mockServerSupabase,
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
      getClaims: async () => {
        proxyGetClaimsCalls++;
        return proxyAuthUser
          ? { data: { claims: { sub: proxyAuthUser.id } }, error: null }
          : { data: null, error: null };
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
        url: 'data:text/javascript,export const getHabitsAndLogsAction = (...a) => globalThis.__ssrTestHooks.getHabitsAndLogsAction(...a); export const getHistoricalHabitLogsAction = (...a) => globalThis.__ssrTestHooks.getHistoricalHabitLogsAction(...a); export const saveHabitAction = async () => ({ success: true }), deleteHabitAction = async () => ({ success: true }), saveHabitLogAction = (...a) => globalThis.__ssrTestHooks.saveHabitLogAction(...a), saveHabitLogsBatchAction = async (logs) => { for (const l of logs) { const res = await globalThis.__ssrTestHooks.saveHabitLogAction(l); if (res && res.success === false) return res; } return { success: true }; }, reorderHabitsAction = async () => ({ success: true }), saveDayNoteAction = (...a) => globalThis.__ssrTestHooks.saveDayNoteAction(...a), savePausePeriodsAction = async () => ({ success: true });',
        shortCircuit: true,
      };
    }
    if (specifier === '../supabase/server') {
      return {
        url: 'data:text/javascript,export const createServerSupabaseClient = () => globalThis.__ssrTestHooks.createServerSupabaseClient();',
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
const { loadInitialHabitData, INITIAL_LOAD_ERROR_MESSAGE } =
  await import('../src/lib/server/habit-data.ts');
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

test('proxy skips supabase.auth.getClaims() for Server Action next-action requests while guarding GET navigation', async () => {
  const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const prevKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://127.0.0.1:54321';
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'test-anon-key';

  try {
    // 1. Server Action POST with next-action header must skip getClaims()
    proxyGetClaimsCalls = 0;
    proxyAuthUser = null;
    const actionReq = new NextRequest('http://127.0.0.1:3000/', {
      method: 'POST',
      headers: { 'next-action': 'deadbeef1234' },
    });
    const actionRes = await proxy(actionReq);
    assert.equal(
      proxyGetClaimsCalls,
      0,
      'proxy must skip getClaims() when next-action header is set'
    );
    assert.equal(actionRes.status, 200);
    assert.ok(actionRes.headers.get('Content-Security-Policy'));
    assert.equal(actionRes.headers.get('X-Content-Type-Options'), 'nosniff');

    // 2. Unauthenticated GET / must still call getClaims() and redirect to /login
    proxyGetClaimsCalls = 0;
    proxyAuthUser = null;
    const unauthGet = new NextRequest('http://127.0.0.1:3000/', { method: 'GET' });
    const unauthRes = await proxy(unauthGet);
    assert.equal(proxyGetClaimsCalls, 1, 'proxy must call getClaims() on GET /');
    assert.equal(unauthRes.status, 307);
    assert.equal(new URL(unauthRes.headers.get('location')).pathname, '/login');

    // 3. Authenticated GET /login must still call getClaims() and redirect to /
    proxyGetClaimsCalls = 0;
    proxyAuthUser = { id: USER_ID };
    const authLoginGet = new NextRequest('http://127.0.0.1:3000/login', {
      method: 'GET',
      headers: { cookie: 'sb-test-auth-token=session-token' },
    });
    const authLoginRes = await proxy(authLoginGet);
    assert.equal(proxyGetClaimsCalls, 1, 'proxy must call getClaims() on GET /login');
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
  assert.ok(
    pageSource.includes('syncedAt: data.syncedAt'),
    'src/app/(app)/page.tsx must forward syncedAt from loadInitialHabitData'
  );
  assert.ok(
    pageSource.includes('windowStartDate: data.windowStartDate'),
    'src/app/(app)/page.tsx must forward windowStartDate from loadInitialHabitData'
  );
  assert.ok(
    pageSource.includes('loadError: data.loadError'),
    'src/app/(app)/page.tsx must forward loadError in initialData'
  );

  const habitDataSource = readFileSync(
    new URL('../src/lib/server/habit-data.ts', import.meta.url),
    'utf8'
  );
  assert.ok(
    habitDataSource.includes('fetchActiveHabitLogs('),
    'loadInitialHabitData must reuse fetchActiveHabitLogs from log-sync.ts'
  );
  assert.equal(
    habitDataSource.includes('.range('),
    false,
    'src/lib/server/habit-data.ts must not use .range() offset pagination'
  );
  assert.equal(
    habitDataSource.includes('function readLogs('),
    false,
    'src/lib/server/habit-data.ts must not keep unused legacy offset readLogs helper'
  );
});

test('SSR hydration with syncedAt and windowStartDate preserves cached history and runs delta sync', async () => {
  clearLocalUserData();
  storage.clear();
  readCalls = 0;
  historicalReadCalls = 0;
  lastSyncOptions = undefined;
  logWriteCalls = 0;
  noteWriteCalls = 0;
  callOrder.length = 0;

  const now = new Date();
  const syncedAt = now.toISOString();
  const formatDaysAgo = (days) => {
    const dt = new Date(now);
    dt.setDate(dt.getDate() - days);
    return dt.toISOString().split('T')[0];
  };
  const windowStartDate = formatDaysAgo(60);
  const oldLogDate = formatDaysAgo(120);
  const recentLogDate = formatDaysAgo(0);
  const oldLogKey = `${HABIT_ID}_${oldLogDate}`;
  const recentLogKey = `${HABIT_ID}_${recentLogDate}`;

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

  const cachedOldLog = {
    id: '20000000-0000-4000-8000-000000000001',
    habit_id: HABIT_ID,
    date: oldLogDate,
    completed: true,
    value: 1,
    status: 'completed',
    created_at: '2026-08-15T08:00:00.000Z',
    updated_at: '2026-08-15T08:00:00.000Z',
  };

  const ssrRecentLog = {
    id: '20000000-0000-4000-8000-000000000002',
    habit_id: HABIT_ID,
    date: recentLogDate,
    completed: true,
    value: 1,
    status: 'completed',
    created_at: '2026-12-28T08:00:00.000Z',
    updated_at: '2026-12-28T08:00:00.000Z',
  };

  // Pre-populate cached historical logs from a prior session
  storage.set(`zenith_habits_${USER_ID}`, JSON.stringify([habit]));
  storage.set(`zenith_logs_${USER_ID}`, JSON.stringify({ [oldLogKey]: cachedOldLog }));
  storage.set(`zenith_history_loaded_${USER_ID}`, 'true');

  hydrateHabitStore({
    user: {
      id: USER_ID,
      username: 'Alex',
      email: 'alex@example.com',
      avatarUrl: null,
      provider: 'email',
    },
    habits: [habit],
    logs: { [recentLogKey]: ssrRecentLog },
    dayNotes: {},
    lastActiveAt: syncedAt,
    isConfigured: true,
    syncedAt,
    windowStartDate,
  });

  const hadPending = reconcileHydratedLocalData(USER_ID);
  assert.equal(hadPending, false);

  const store = useHabitStore();
  assert.equal(store.isHistoryLoaded, true, 'cached history must remain marked loaded');
  assert.deepEqual(
    store.logs[oldLogKey],
    cachedOldLog,
    'cached historical log older than windowStartDate must be preserved'
  );
  assert.deepEqual(store.logs[recentLogKey], ssrRecentLog);
  assert.equal(
    storage.get(`zenith_logs_watermark_${USER_ID}`),
    syncedAt,
    'SSR syncedAt watermark must be persisted'
  );

  // loadHistoricalLogs must be a no-op once history is marked loaded
  await store.loadHistoricalLogs();
  assert.equal(historicalReadCalls, 0, 'must not refetch historical logs when cache was restored');

  // First post-hydration cloud sync must send sinceUpdatedAt (delta mode)
  await store.syncWithCloud();
  assert.equal(readCalls, 1);
  assert.deepEqual(lastSyncOptions, { sinceUpdatedAt: syncedAt });
});

function createMockSupabase({
  habitsRes = { data: [], error: null },
  logsRes = { data: [], error: null },
  notesRes = { data: [], error: null },
  profileRes = { data: null, error: null },
} = {}) {
  const makeChain = (result) => {
    const chain = {
      select: () => chain,
      eq: () => chain,
      gte: () => chain,
      gt: () => chain,
      lte: () => chain,
      lt: () => chain,
      or: () => chain,
      order: () => chain,
      limit: () => chain,
      range: async () => result,
      maybeSingle: async () => result,
      delete: () => chain,
      update: () => chain,
      then: (resolve, reject) => Promise.resolve(result).then(resolve, reject),
    };
    return chain;
  };

  return {
    auth: {
      getUser: async () => ({
        data: {
          user: {
            id: USER_ID,
            email: 'alex@example.com',
            user_metadata: { display_name: 'Alex' },
            app_metadata: { provider: 'email' },
          },
        },
        error: null,
      }),
    },
    from: (table) => {
      if (table === 'habits') return makeChain(habitsRes);
      if (table === 'habit_logs') return makeChain(logsRes);
      if (table === 'day_notes') return makeChain(notesRes);
      if (table === 'profiles') return makeChain(profileRes);
      return makeChain({ data: null, error: null });
    },
  };
}

test('loadInitialHabitData returns sanitized loadError when habits, logs, or day_notes query fails', async () => {
  const rawDbMessage = 'FATAL: relation "public.habits" does not exist (pg_internal 42P01)';
  const originalConsoleError = console.error;
  console.error = () => {};

  try {
    for (const [label, overrides] of [
      ['habitsRes', { habitsRes: { data: null, error: { code: '42P01', message: rawDbMessage } } }],
      ['logsRes', { logsRes: { data: null, error: { code: '57014', message: rawDbMessage } } }],
      ['notesRes', { notesRes: { data: null, error: { code: '53300', message: rawDbMessage } } }],
    ]) {
      mockServerSupabase = createMockSupabase(overrides);
      const result = await loadInitialHabitData();
      assert.equal(result.isConfigured, true, `${label}: isConfigured should be true`);
      assert.equal(result.user?.id, USER_ID, `${label}: user should be preserved`);
      assert.equal(result.loadError, INITIAL_LOAD_ERROR_MESSAGE, `${label}: must return loadError`);
      assert.equal(
        result.loadError?.includes(rawDbMessage),
        false,
        `${label}: loadError must not expose raw DB details`
      );
      assert.deepEqual(result.habits, []);
      assert.deepEqual(result.logs, {});
      assert.deepEqual(result.dayNotes, {});
    }

    // Healthy query returns syncedAt and windowStartDate with no loadError
    mockServerSupabase = createMockSupabase({
      habitsRes: {
        data: [
          {
            id: HABIT_ID,
            user_id: USER_ID,
            title: 'Morning Run',
            category: 'fitness',
            color: '#A83B24',
            icon: 'Flame',
            type: 'boolean',
            target_value: 1,
            frequency: 'daily',
            archived: false,
            sort_order: 0,
            created_at: '2026-01-01T00:00:00.000Z',
          },
        ],
        error: null,
      },
    });
    const healthy = await loadInitialHabitData();
    assert.equal(healthy.loadError, undefined);
    assert.ok(healthy.syncedAt, 'healthy load must include syncedAt');
    assert.ok(healthy.windowStartDate, 'healthy load must include windowStartDate');
    assert.equal(healthy.habits.length, 1);
  } finally {
    console.error = originalConsoleError;
    mockServerSupabase = null;
  }
});

test('failed SSR load falls back to localStorage cache without overwriting it and recovers on Retry sync', async () => {
  clearLocalUserData();
  storage.clear();
  readCalls = 0;
  readOptionsHistory.length = 0;
  logWriteCalls = 0;
  noteWriteCalls = 0;
  callOrder.length = 0;
  localStorageReads = 0;
  localStorageWrites = [];

  const today = getTodayDateString();
  const logKey = `${HABIT_ID}_${today}`;
  const cachedWatermark = new Date(Date.now() - 60_000).toISOString();
  const cachedHabit = {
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
  const cachedLog = {
    id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    habit_id: HABIT_ID,
    date: today,
    completed: true,
    value: 1,
    status: 'completed',
    created_at: '2026-12-25T08:00:00.000Z',
    updated_at: '2026-12-25T08:00:00.000Z',
  };

  // Seed existing localStorage cache including pending offline write
  storage.set(`zenith_habits_${USER_ID}`, JSON.stringify([cachedHabit]));
  storage.set(`zenith_logs_${USER_ID}`, JSON.stringify({ [logKey]: cachedLog }));
  storage.set(`zenith_day_notes_${USER_ID}`, JSON.stringify({ [today]: 'Cached note' }));
  storage.set(`zenith_logs_watermark_${USER_ID}`, cachedWatermark);
  storage.set(`zenith_history_loaded_${USER_ID}`, 'true');
  storage.set(`zenith_pending_keys_${USER_ID}`, JSON.stringify([`log:${logKey}`]));

  const failedInitialData = {
    user: {
      id: USER_ID,
      username: 'Alex',
      email: 'alex@example.com',
      avatarUrl: null,
      provider: 'email',
    },
    habits: [],
    logs: {},
    dayNotes: {},
    lastActiveAt: null,
    isConfigured: true,
    loadError: INITIAL_LOAD_ERROR_MESSAGE,
  };

  // 1. Server snapshot and pre-render hydration must expose syncError and isInitialSyncDone: false
  // without reading localStorage (to prevent React hydration mismatches).
  const snapshot = createHabitStoreSnapshot(failedInitialData);
  assert.equal(snapshot.syncError, INITIAL_LOAD_ERROR_MESSAGE);
  assert.equal(snapshot.isInitialSyncDone, false);

  localStorageReads = 0;
  localStorageWrites = [];
  hydrateHabitStore(failedInitialData);
  assert.equal(localStorageReads, 0, 'hydrateHabitStore must not read localStorage pre-render');
  assert.equal(useHabitStore().syncError, INITIAL_LOAD_ERROR_MESSAGE);
  assert.equal(useHabitStore().isInitialSyncDone, false);

  // 2. Keep DB failing during initial mount recovery sync
  nextGetHabitsResponse = {
    success: false,
    isConfigured: true,
    error: 'Failed to fetch data',
  };
  const originalSaveLog = globalThis.__ssrTestHooks.saveHabitLogAction;
  globalThis.__ssrTestHooks.saveHabitLogAction = async () => ({
    success: false,
    error: 'Database unavailable',
  });

  try {
    const didFallback = reconcileHydratedLocalData(USER_ID);
    assert.equal(didFallback, true);

    // Must not overwrite cached habits, logs, or day notes in localStorage
    assert.equal(
      localStorageWrites.some(
        ([key]) =>
          key === `zenith_habits_${USER_ID}` ||
          key === `zenith_logs_${USER_ID}` ||
          key === `zenith_day_notes_${USER_ID}`
      ),
      false,
      'reconcileHydratedLocalData must not overwrite localStorage on SSR loadError'
    );

    // Cached habits, logs, day notes, history flag, and syncError must be active in the store
    const storeAfterMount = useHabitStore();
    assert.equal(storeAfterMount.habits.length, 1);
    assert.equal(storeAfterMount.habits[0].title, 'Morning Run');
    assert.equal(storeAfterMount.logs[logKey]?.completed, true);
    assert.equal(storeAfterMount.dayNotes[today], 'Cached note');
    assert.equal(storeAfterMount.isHistoryLoaded, true);
    assert.ok(storeAfterMount.syncError, 'syncError must remain set on SSR loadError');

    await new Promise((resolve) => setTimeout(resolve, 25));

    // Pending keys and localStorage cache must still be intact after failed recovery sync
    assert.equal(JSON.parse(storage.get(`zenith_habits_${USER_ID}`)).length, 1);
    assert.equal(JSON.parse(storage.get(`zenith_logs_${USER_ID}`))[logKey]?.completed, true);
    assert.equal(JSON.parse(storage.get(`zenith_day_notes_${USER_ID}`))[today], 'Cached note');
    assert.deepEqual(JSON.parse(storage.get(`zenith_pending_keys_${USER_ID}`)), [`log:${logKey}`]);
    assert.ok(useHabitStore().syncError, 'syncError must stay visible until recovery succeeds');

    // 3. Database recovers; user clicks Retry sync (syncWithCloud)
    globalThis.__ssrTestHooks.saveHabitLogAction = originalSaveLog;
    const recoveredWatermark = new Date().toISOString();
    nextGetHabitsResponse = {
      success: true,
      isConfigured: true,
      user: failedInitialData.user,
      habits: [cachedHabit],
      logs: { [logKey]: cachedLog },
      dayNotes: { [today]: 'Fresh server note' },
      lastActiveAt: recoveredWatermark,
      syncMode: 'delta',
      syncedAt: recoveredWatermark,
    };

    await useHabitStore().syncWithCloud();

    const recoveredStore = useHabitStore();
    assert.equal(recoveredStore.syncError, null, 'Retry sync must clear syncError on recovery');
    assert.equal(recoveredStore.isInitialSyncDone, true);
    assert.equal(recoveredStore.habits.length, 1);
    assert.equal(recoveredStore.dayNotes[today], 'Fresh server note');
    assert.equal(logWriteCalls, 1, 'pending offline write must flush on recovery');
    assert.deepEqual(
      readOptionsHistory.at(-1),
      { sinceUpdatedAt: cachedWatermark },
      'recovery sync must use restored watermark'
    );
  } finally {
    globalThis.__ssrTestHooks.saveHabitLogAction = originalSaveLog;
    nextGetHabitsResponse = null;
  }
});

test('healthy SSR load preserves >60-day cached logs and sends sinceUpdatedAt on first client sync', async () => {
  clearLocalUserData();
  storage.clear();
  readCalls = 0;
  readOptionsHistory.length = 0;
  nextGetHabitsResponse = null;

  const today = getTodayDateString();
  const oldDate = '2026-08-01';
  const windowStartDate = '2026-10-30';
  const ssrSyncedAt = new Date(Date.now() - 30_000).toISOString();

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
  const oldLogKey = `${HABIT_ID}_${oldDate}`;
  const recentLogKey = `${HABIT_ID}_${today}`;
  const oldLog = {
    id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
    habit_id: HABIT_ID,
    date: oldDate,
    completed: true,
    value: 1,
    status: 'completed',
    created_at: '2026-08-01T08:00:00.000Z',
    updated_at: '2026-08-01T08:00:00.000Z',
  };
  const recentLog = {
    id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
    habit_id: HABIT_ID,
    date: today,
    completed: true,
    value: 1,
    status: 'completed',
    created_at: '2026-12-25T08:00:00.000Z',
    updated_at: '2026-12-25T08:00:00.000Z',
  };

  // Seed localStorage with a historical log older than windowStartDate
  storage.set(`zenith_habits_${USER_ID}`, JSON.stringify([habit]));
  storage.set(`zenith_logs_${USER_ID}`, JSON.stringify({ [oldLogKey]: oldLog }));
  storage.set(`zenith_history_loaded_${USER_ID}`, 'true');

  hydrateHabitStore({
    user: {
      id: USER_ID,
      username: 'Alex',
      email: 'alex@example.com',
      avatarUrl: null,
      provider: 'email',
    },
    habits: [habit],
    logs: { [recentLogKey]: recentLog },
    dayNotes: {},
    lastActiveAt: ssrSyncedAt,
    isConfigured: true,
    syncedAt: ssrSyncedAt,
    windowStartDate,
  });

  const hadPending = reconcileHydratedLocalData(USER_ID);
  assert.equal(hadPending, false);
  assert.equal(readCalls, 0);

  // Older log must be preserved in both the store and localStorage
  const store = useHabitStore();
  assert.equal(store.logs[oldLogKey]?.completed, true, 'store must keep cached >60-day log');
  assert.equal(store.logs[recentLogKey]?.completed, true, 'store must include recent SSR log');
  assert.equal(store.isHistoryLoaded, true);
  assert.equal(storage.get(`zenith_logs_watermark_${USER_ID}`), ssrSyncedAt);

  const persistedLogs = JSON.parse(storage.get(`zenith_logs_${USER_ID}`));
  assert.equal(persistedLogs[oldLogKey]?.completed, true, 'localStorage must keep >60-day log');
  assert.equal(persistedLogs[recentLogKey]?.completed, true);

  // First client cloud sync must use delta mode with sinceUpdatedAt from SSR syncedAt
  await store.syncWithCloud();
  assert.equal(readCalls, 1);
  assert.deepEqual(readOptionsHistory[0], { sinceUpdatedAt: ssrSyncedAt });
});

test('failed SSR load with empty localStorage keeps syncError visible and recovers on Retry sync', async () => {
  clearLocalUserData();
  storage.clear();
  readCalls = 0;
  readOptionsHistory.length = 0;

  const user = {
    id: USER_ID,
    username: 'Alex',
    email: 'alex@example.com',
    avatarUrl: null,
    provider: 'email',
  };
  const habit = {
    id: HABIT_ID,
    title: 'Evening Walk',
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

  hydrateHabitStore({
    user,
    habits: [],
    logs: {},
    dayNotes: {},
    lastActiveAt: null,
    isConfigured: true,
    loadError: INITIAL_LOAD_ERROR_MESSAGE,
  });

  nextGetHabitsResponse = {
    success: false,
    isConfigured: true,
    error: 'Failed to fetch data',
  };

  try {
    reconcileHydratedLocalData(USER_ID);
    await new Promise((resolve) => setTimeout(resolve, 25));

    const storeWhileDown = useHabitStore();
    assert.equal(storeWhileDown.habits.length, 0);
    assert.equal(storeWhileDown.syncError, 'Failed to fetch data');
    assert.equal(readOptionsHistory[0], undefined, 'empty cache must request full window sync');

    // DB recovers and user clicks Retry sync
    const recoveredWatermark = new Date().toISOString();
    nextGetHabitsResponse = {
      success: true,
      isConfigured: true,
      user,
      habits: [habit],
      logs: {},
      dayNotes: {},
      lastActiveAt: recoveredWatermark,
      syncMode: 'window',
      syncedAt: recoveredWatermark,
    };

    await useHabitStore().syncWithCloud();

    const recoveredStore = useHabitStore();
    assert.equal(recoveredStore.syncError, null);
    assert.equal(recoveredStore.habits.length, 1);
    assert.equal(recoveredStore.habits[0].title, 'Evening Walk');
  } finally {
    nextGetHabitsResponse = null;
  }
});

test('loadInitialHabitData reuses fetchActiveHabitLogs keyset pagination and preserves error fallback', async () => {
  const activeHabitId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const archivedHabitId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  let rangeCalled = false;
  const logQueries = [];

  const createMockClient = ({ failLogs = false } = {}) => ({
    auth: {
      getUser: async () => ({
        data: {
          user: {
            id: USER_ID,
            email: 'alex@example.com',
            user_metadata: { display_name: 'Alex' },
            app_metadata: { provider: 'email' },
          },
        },
        error: null,
      }),
    },
    from(table) {
      const state = {
        table,
        selectClause: null,
        eqFilters: {},
        gteFilters: {},
        limitVal: null,
      };
      const builder = {
        select(cols) {
          state.selectClause = cols;
          return builder;
        },
        eq(col, val) {
          state.eqFilters[col] = val;
          return builder;
        },
        gt() {
          return builder;
        },
        gte(col, val) {
          state.gteFilters[col] = val;
          return builder;
        },
        lte() {
          return builder;
        },
        lt() {
          return builder;
        },
        or() {
          return builder;
        },
        order() {
          return builder;
        },
        limit(n) {
          state.limitVal = n;
          return builder;
        },
        range() {
          rangeCalled = true;
          return builder;
        },
        delete() {
          return builder;
        },
        update() {
          return builder;
        },
        maybeSingle() {
          return Promise.resolve({
            data: {
              display_name: 'Alex',
              avatar_url: null,
              last_seen_at: '2026-12-28T10:00:00.000Z',
              updated_at: '2026-12-28T10:00:00.000Z',
            },
            error: null,
          });
        },
        then(resolve, reject) {
          if (table === 'habits') {
            return Promise.resolve({
              data: [
                {
                  id: activeHabitId,
                  user_id: USER_ID,
                  title: 'Active Habit',
                  category: 'fitness',
                  color: '#A83B24',
                  icon: 'Flame',
                  type: 'boolean',
                  target_value: 1,
                  frequency: 'daily',
                  archived: false,
                  sort_order: 0,
                  created_at: '2026-01-01T00:00:00.000Z',
                },
                {
                  id: archivedHabitId,
                  user_id: USER_ID,
                  title: 'Archived Habit',
                  category: 'fitness',
                  color: '#6E7F5E',
                  icon: 'Flame',
                  type: 'boolean',
                  target_value: 1,
                  frequency: 'daily',
                  archived: true,
                  sort_order: 1,
                  created_at: '2026-01-01T00:00:00.000Z',
                },
              ],
              error: null,
            }).then(resolve, reject);
          }
          if (table === 'habit_logs') {
            logQueries.push(state);
            if (failLogs) {
              return Promise.resolve({
                data: null,
                error: { code: '500', message: 'db error' },
              }).then(resolve, reject);
            }
            const allRows = [
              {
                id: '30000000-0000-4000-8000-000000000001',
                habit_id: activeHabitId,
                date: getTodayDateString(),
                completed: true,
                value: 1,
                status: 'completed',
                created_at: '2026-12-28T08:00:00.000Z',
                updated_at: '2026-12-28T08:00:00.000Z',
              },
              {
                id: '30000000-0000-4000-8000-000000000002',
                habit_id: archivedHabitId,
                date: getTodayDateString(),
                completed: true,
                value: 1,
                status: 'completed',
                created_at: '2026-12-28T08:00:00.000Z',
                updated_at: '2026-12-28T08:00:00.000Z',
              },
            ];
            const filtered =
              state.eqFilters['habits.archived'] === false
                ? allRows.filter((r) => r.habit_id === activeHabitId)
                : allRows;
            return Promise.resolve({ data: filtered, error: null }).then(resolve, reject);
          }
          return Promise.resolve({ data: [], error: null }).then(resolve, reject);
        },
      };
      return builder;
    },
  });

  mockServerSupabase = createMockClient({ failLogs: false });
  const result = await loadInitialHabitData();

  assert.equal(rangeCalled, false, 'loadInitialHabitData must not use .range() offset pagination');
  assert.equal(logQueries.length, 1);
  assert.ok(
    logQueries[0].selectClause.includes('habits!inner(id)'),
    'loadInitialHabitData must join habits!inner(id) via fetchActiveHabitLogs'
  );
  assert.equal(
    logQueries[0].eqFilters['habits.archived'],
    false,
    'loadInitialHabitData must filter habits.archived = false'
  );
  assert.equal(logQueries[0].limitVal, 500);
  assert.ok(result.syncedAt, 'successful SSR load must return syncedAt');
  assert.ok(result.windowStartDate, 'successful SSR load must return windowStartDate');
  assert.deepEqual(Object.keys(result.logs), [`${activeHabitId}_${getTodayDateString()}`]);

  // Error fallback must omit syncedAt and windowStartDate so client falls back to full window sync
  const origConsoleError = console.error;
  console.error = () => {};
  try {
    mockServerSupabase = createMockClient({ failLogs: true });
    const fallback = await loadInitialHabitData();
    assert.equal(fallback.syncedAt, undefined);
    assert.equal(fallback.windowStartDate, undefined);
    assert.equal(fallback.loadError, INITIAL_LOAD_ERROR_MESSAGE);
    assert.deepEqual(fallback.logs, {});
  } finally {
    console.error = origConsoleError;
    mockServerSupabase = null;
  }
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
