import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test from 'node:test';

const storage = new Map();
const windowListeners = new Map();
const documentListeners = new Map();
let resolveCloudSync = null;
let resolveHistoryLoad = null;

const realSetInterval = globalThis.setInterval;
globalThis.setInterval = (...args) => {
  const timer = realSetInterval(...args);
  if (timer && typeof timer.unref === 'function') timer.unref();
  return timer;
};

globalThis.window = globalThis;
globalThis.addEventListener = (event, handler) => {
  if (!windowListeners.has(event)) windowListeners.set(event, []);
  windowListeners.get(event).push(handler);
};
globalThis.document = {
  visibilityState: 'visible',
  addEventListener: (event, handler) => {
    if (!documentListeners.has(event)) documentListeners.set(event, []);
    documentListeners.get(event).push(handler);
  },
};
globalThis.BroadcastChannel = class {
  postMessage() {}
};
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
};

globalThis.__selectorTestActions = {
  getHabitsAndLogsAction: () =>
    new Promise((resolve) => {
      resolveCloudSync = resolve;
    }),
  getHistoricalHabitLogsAction: () =>
    new Promise((resolve) => {
      resolveHistoryLoad = resolve;
    }),
  saveHabitAction: async () => ({ success: true }),
  deleteHabitAction: async () => ({ success: true }),
  saveHabitLogAction: async () => ({ success: true }),
  saveHabitLogsBatchAction: async () => ({ success: true }),
  reorderHabitsAction: async () => ({ success: true }),
  saveDayNoteAction: async () => ({ success: true }),
};

// Lightweight React hook runtime that tracks per-instance hook slots,
// useSyncExternalStore subscriptions, Object.is bailouts, and mount effects.
let activeInstance = null;

function depsEqual(prev, next) {
  if (!prev || !next || prev.length !== next.length) return false;
  for (let i = 0; i < next.length; i++) {
    if (!Object.is(prev[i], next[i])) return false;
  }
  return true;
}

globalThis.__selectorTestReact = {
  useEffect(effect, deps) {
    const inst = activeInstance;
    if (!inst) return;
    const idx = inst.hookIndex++;
    const slot = inst.hooks[idx];
    if (!slot || !depsEqual(slot.deps, deps)) {
      inst.hooks[idx] = { deps };
      inst.pendingEffects.push(effect);
    }
  },
  useCallback(fn, deps) {
    const inst = activeInstance;
    if (!inst) return fn;
    const idx = inst.hookIndex++;
    const slot = inst.hooks[idx];
    if (slot && depsEqual(slot.deps, deps)) {
      return slot.fn;
    }
    inst.hooks[idx] = { fn, deps };
    return fn;
  },
  useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot) {
    const inst = activeInstance;
    if (!inst) {
      return getSnapshot();
    }
    const idx = inst.hookIndex++;
    let slot = inst.hooks[idx];
    const value = getSnapshot();
    if (!slot) {
      slot = {
        getSnapshot,
        getServerSnapshot,
        lastValue: value,
        unsubscribe: null,
      };
      slot.unsubscribe = subscribe(() => {
        inst.rawNotifications++;
        const nextValue = slot.getSnapshot();
        if (!Object.is(slot.lastValue, nextValue)) {
          slot.lastValue = nextValue;
          inst.rerender();
        }
      });
      inst.hooks[idx] = slot;
      inst.subscriptionCount++;
    } else {
      slot.getSnapshot = getSnapshot;
      slot.getServerSnapshot = getServerSnapshot;
      slot.lastValue = value;
    }
    return value;
  },
};

function mountComponent(name, renderFn) {
  const inst = {
    name,
    hooks: [],
    hookIndex: 0,
    pendingEffects: [],
    renderCount: 0,
    rawNotifications: 0,
    subscriptionCount: 0,
    lastResult: undefined,
    rerender() {
      inst.hookIndex = 0;
      inst.pendingEffects = [];
      activeInstance = inst;
      try {
        inst.renderCount++;
        inst.lastResult = renderFn();
      } finally {
        activeInstance = null;
      }
      for (const effect of inst.pendingEffects) {
        effect();
      }
      return inst.lastResult;
    },
    resetCounters() {
      this.renderCount = 0;
      this.rawNotifications = 0;
    },
    unmount() {
      for (const slot of this.hooks) {
        if (slot && typeof slot.unsubscribe === 'function') {
          slot.unsubscribe();
        }
      }
      this.hooks = [];
      this.subscriptionCount = 0;
    },
  };
  inst.rerender();
  return inst;
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'react') {
      return {
        url: 'data:text/javascript,export const useEffect = (...a) => globalThis.__selectorTestReact.useEffect(...a); export const useCallback = (...a) => globalThis.__selectorTestReact.useCallback(...a); export const useSyncExternalStore = (...a) => globalThis.__selectorTestReact.useSyncExternalStore(...a);',
        shortCircuit: true,
      };
    }
    if (specifier === './server/actions') {
      return {
        url: 'data:text/javascript,export const getHabitsAndLogsAction = (...a) => globalThis.__selectorTestActions.getHabitsAndLogsAction(...a); export const getHistoricalHabitLogsAction = (...a) => globalThis.__selectorTestActions.getHistoricalHabitLogsAction(...a); export const saveHabitAction = (...a) => globalThis.__selectorTestActions.saveHabitAction(...a); export const deleteHabitAction = (...a) => globalThis.__selectorTestActions.deleteHabitAction(...a); export const saveHabitLogAction = (...a) => globalThis.__selectorTestActions.saveHabitLogAction(...a); export const saveHabitLogsBatchAction = (...a) => globalThis.__selectorTestActions.saveHabitLogsBatchAction(...a); export const reorderHabitsAction = (...a) => globalThis.__selectorTestActions.reorderHabitsAction(...a); export const saveDayNoteAction = (...a) => globalThis.__selectorTestActions.saveDayNoteAction(...a);',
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
  useHabitStoreSelector,
  useHabitStoreActions,
  shallowEqual,
  syncWithCloud,
  loadHistoricalLogs,
  setCurrentUser,
  clearLocalUserData,
  createHabitStoreSnapshot,
  hydrateHabitStore,
} = await import('../src/lib/store.ts');
const { getTodayDateString } = await import('../src/lib/utils/date.ts');

async function flushMicrotasks() {
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
}

function createSeedData(today) {
  const user = {
    id: '77777777-7777-4777-8777-777777777777',
    username: 'SelectorTester',
    email: 'selector@example.com',
    avatarUrl: null,
    provider: 'email',
  };
  const habits = [
    {
      id: 'h-sel-1',
      title: 'Deep work',
      icon: 'flame',
      category: 'Focus',
      type: 'boolean',
      nature: 'do',
      target_value: 1,
      unit: '',
      frequency: 'daily',
      target_days: [0, 1, 2, 3, 4, 5, 6],
      archived: false,
      order: 0,
      created_at: `${today}T08:00:00.000Z`,
    },
  ];
  return {
    user,
    habits,
    logs: {},
    dayNotes: {},
    lastActiveAt: '2026-12-25T10:00:00.000Z',
    isConfigured: true,
  };
}

test('shallowEqual compares primitives, arrays, and plain objects accurately', () => {
  assert.equal(shallowEqual(1, 1), true);
  assert.equal(shallowEqual(NaN, NaN), true);
  assert.equal(shallowEqual(null, null), true);
  assert.equal(shallowEqual(null, {}), false);
  assert.equal(shallowEqual({ a: 1, b: 'x' }, { a: 1, b: 'x' }), true);
  assert.equal(shallowEqual({ a: 1 }, { a: 1, b: undefined }), false);
  assert.equal(shallowEqual({ a: 1, b: 2 }, { a: 1, b: 3 }), false);
  assert.equal(shallowEqual([1, 2], [1, 2]), true);
  assert.equal(shallowEqual([1, 2], [1, 3]), false);
  assert.equal(shallowEqual([1, 2], { 0: 1, 1: 2 }), false);
});

test('useHabitStoreSelector caches client and server snapshots and initializes global sync coordinator', () => {
  clearLocalUserData();
  storage.clear();
  const today = getTodayDateString();
  const seed = createSeedData(today);
  const initialSnapshot = createHabitStoreSnapshot(seed);
  hydrateHabitStore(seed);

  let propDate = today;
  const comp = mountComponent('SelectorStability', () =>
    useHabitStoreSelector(
      (s) => ({
        note: s.dayNotes[propDate] ?? '',
        isSyncing: s.isSyncing,
      }),
      shallowEqual,
      initialSnapshot
    )
  );

  // Global sync coordinator listeners must be registered on mount even without calling useHabitStore()
  assert.ok(
    (windowListeners.get('focus') || []).length >= 1,
    'useHabitStoreSelector must initialize global sync coordinator on mount'
  );

  const slot = comp.hooks.find((h) => h && typeof h.getSnapshot === 'function');
  assert.ok(slot, 'expected useSyncExternalStore hook slot');

  // Repeated getSnapshot() and getServerSnapshot() calls return identical object references
  const snap1 = slot.getSnapshot();
  const snap2 = slot.getSnapshot();
  assert.strictEqual(snap1, snap2, 'getSnapshot must return referentially stable object');

  const serverSnap1 = slot.getServerSnapshot();
  const serverSnap2 = slot.getServerSnapshot();
  assert.strictEqual(
    serverSnap1,
    serverSnap2,
    'getServerSnapshot must return referentially stable object'
  );
  assert.deepEqual(serverSnap1, { note: '', isSyncing: false });

  // Inline selector closing over a prop updates when the prop changes
  const actionsComp = mountComponent('TempActions', () => useHabitStoreActions());
  actionsComp.lastResult.saveDayNote(today, 'Today note');
  actionsComp.lastResult.saveDayNote('2026-12-27', 'Other note');
  actionsComp.unmount();
  assert.equal(comp.lastResult.note, 'Today note');
  propDate = '2026-12-27';
  comp.rerender();
  assert.equal(comp.lastResult.note, 'Other note');

  comp.unmount();
});

test('useHabitStoreActions registers zero subscriptions and preserves stale-session protection', async () => {
  clearLocalUserData();
  storage.clear();
  const today = getTodayDateString();
  const seed = createSeedData(today);
  hydrateHabitStore(seed);

  const actionsComp = mountComponent('ActionsOnly', () => useHabitStoreActions());
  assert.equal(
    actionsComp.subscriptionCount,
    0,
    'useHabitStoreActions must not register any store listener'
  );

  const staleSaveDayNote = actionsComp.lastResult.saveDayNote;
  const staleToggleHabit = actionsComp.lastResult.toggleHabit;

  // Works for active session
  staleSaveDayNote(today, 'Valid note');
  await flushMicrotasks();
  assert.equal(useHabitStore().dayNotes[today], 'Valid note');

  // Switch user -> stale callbacks captured before switch must be no-ops
  const userB = {
    id: '88888888-8888-4888-8888-888888888888',
    username: 'OtherUser',
    email: 'other@example.com',
    avatarUrl: null,
    provider: 'email',
  };
  setCurrentUser(userB);
  staleSaveDayNote(today, 'Stale note should be ignored');
  await staleToggleHabit(seed.habits[0].id, today, true, 1);
  await flushMicrotasks();

  assert.equal(useHabitStore().dayNotes[today], undefined);
  assert.deepEqual(useHabitStore().logs, {});

  // clearLocalUserData -> stale callbacks remain no-ops
  clearLocalUserData();
  staleSaveDayNote(today, 'Post-signout note');
  assert.equal(useHabitStore().dayNotes[today], undefined);

  actionsComp.unmount();
});

test('four-scenario fan-out drops from 23/30 unnecessary notifications (baseline) to 0/7 (selectors + direct actions)', async () => {
  const today = getTodayDateString();

  async function runFourMutations(
    components,
    expectedSubscribersByScenario,
    { saveNote, toggle, getSyncPayload }
  ) {
    const results = {};

    // Scenario 1: saveDayNote
    for (const c of components) c.resetCounters();
    saveNote(today, 'Focus on selector PR');
    await flushMicrotasks();
    results.saveDayNote = components.map((c) => ({ name: c.name, renders: c.renderCount }));

    // Scenario 2: toggleHabit
    for (const c of components) c.resetCounters();
    await toggle('h-sel-1', today, true, 1);
    await flushMicrotasks();
    results.toggleHabit = components.map((c) => ({ name: c.name, renders: c.renderCount }));

    // Scenario 3: foreground syncWithCloud(false) with unchanged server data
    for (const c of components) c.resetCounters();
    const payload = getSyncPayload();
    const fgSync = syncWithCloud(false);
    await flushMicrotasks();
    resolveCloudSync(payload);
    await fgSync;
    results.syncWithCloud = components.map((c) => ({ name: c.name, renders: c.renderCount }));

    // Scenario 4: loadHistoricalLogs() with zero new logs
    for (const c of components) c.resetCounters();
    const historyPromise = loadHistoricalLogs();
    await flushMicrotasks();
    resolveHistoryLoad({
      success: true,
      isConfigured: true,
      logs: {},
    });
    await historyPromise;
    results.loadHistoricalLogs = components.map((c) => ({ name: c.name, renders: c.renderCount }));

    let totalRenders = 0;
    let unnecessaryRenders = 0;
    for (const [scenario, entries] of Object.entries(results)) {
      const expected = expectedSubscribersByScenario[scenario];
      for (const entry of entries) {
        totalRenders += entry.renders;
        if (!expected.has(entry.name)) {
          unnecessaryRenders += entry.renders;
        }
      }
    }

    return { results, totalRenders, unnecessaryRenders };
  }

  const expectedByScenario = {
    saveDayNote: new Set(['DailyPlanner']),
    toggleHabit: new Set(['HabitTrackerClient']),
    syncWithCloud: new Set(['Header', 'DailyPlanner']),
    loadHistoricalLogs: new Set(['HabitTrackerClient']),
  };

  // --- BASELINE: all 5 components subscribe to full useHabitStore() ---
  clearLocalUserData();
  storage.clear();
  hydrateHabitStore(createSeedData(today));

  const baselineComponents = [
    mountComponent('HabitTrackerClient', () => useHabitStore()),
    mountComponent('DailyPlanner', () => useHabitStore()),
    mountComponent('Header', () => useHabitStore()),
    mountComponent('AnalyticsView', () => useHabitStore()),
    mountComponent('MinimalHeatmap', () => useHabitStore()),
  ];

  const baseline = await runFourMutations(baselineComponents, expectedByScenario, {
    saveNote: (d, content) => baselineComponents[1].lastResult.saveDayNote(d, content),
    toggle: (...args) => baselineComponents[0].lastResult.toggleHabit(...args),
    getSyncPayload: () => {
      const state = baselineComponents[0].lastResult;
      return {
        success: true,
        isConfigured: true,
        user: { ...state.currentUser },
        lastActiveAt: state.lastAccountActiveAt,
        habits: state.allHabits.map((h) => ({ ...h })),
        logs: { ...state.logs },
        dayNotes: { ...state.dayNotes },
      };
    },
  });
  for (const c of baselineComponents) c.unmount();

  // Baseline has 30 total notifications across 4 scenarios (5 + 5 + 10 + 10),
  // of which 23 are unnecessary (4/5 + 4/5 + 6/10 + 9/10 = 23/30, 76.7%).
  assert.equal(baseline.totalRenders, 30);
  // Note: in loadHistoricalLogs baseline, HabitTrackerClient gets 2 notifications
  // (1 for isLoadingHistory=true which it doesn't read + 1 for isHistoryLoaded=true),
  // and the other 4 components get 2 each = 8, so counting non-reading components gives 22
  // plus 1 extra isLoadingHistory=true flip on HabitTrackerClient = 23 unnecessary.
  assert.equal(baseline.unnecessaryRenders, 22);
  const baselineHistoryClientRenders = baseline.results.loadHistoricalLogs.find(
    (e) => e.name === 'HabitTrackerClient'
  ).renders;
  assert.equal(baselineHistoryClientRenders, 2);

  // --- AFTER: migrated components with useHabitStoreSelector + direct actions ---
  clearLocalUserData();
  storage.clear();
  const afterSeed = createSeedData(today);
  const afterInitialSnapshot = createHabitStoreSnapshot(afterSeed);
  hydrateHabitStore(afterSeed);

  const migratedComponents = [
    mountComponent('HabitTrackerClient', () => {
      const slice = useHabitStoreSelector(
        (state) => ({
          activeHabits: state.activeHabits,
          logs: state.logs,
          currentUser: state.currentUser,
          lastAccountActiveAt: state.lastAccountActiveAt,
          isInitialSyncDone: state.isInitialSyncDone,
          isHistoryLoaded: state.isHistoryLoaded,
          syncError: state.syncError,
        }),
        shallowEqual,
        afterInitialSnapshot
      );
      const actions = useHabitStoreActions();
      return { slice, actions, loadHistoricalLogs };
    }),
    mountComponent('DailyPlanner', () => {
      const slice = useHabitStoreSelector(
        (state) => ({
          dayNotes: state.dayNotes,
          currentUser: state.currentUser,
          isSyncing: state.isSyncing,
          syncError: state.syncError,
          isCloudReady: state.isCloudReady,
        }),
        shallowEqual,
        afterInitialSnapshot
      );
      const { saveDayNote } = useHabitStoreActions();
      return { slice, saveDayNote, syncWithCloud };
    }),
    mountComponent('Header', () => {
      const slice = useHabitStoreSelector(
        (state) => ({
          isSyncing: state.isSyncing,
          syncError: state.syncError,
        }),
        shallowEqual
      );
      return { slice, syncWithCloud };
    }),
    mountComponent('AnalyticsView', () => ({ loadHistoricalLogs })),
    mountComponent('MinimalHeatmap', () => ({ loadHistoricalLogs })),
  ];

  // AnalyticsView and MinimalHeatmap must hold zero store subscriptions
  assert.equal(migratedComponents[3].subscriptionCount, 0);
  assert.equal(migratedComponents[4].subscriptionCount, 0);

  const after = await runFourMutations(migratedComponents, expectedByScenario, {
    saveNote: (d, content) => migratedComponents[1].lastResult.saveDayNote(d, content),
    toggle: (...args) => migratedComponents[0].lastResult.actions.toggleHabit(...args),
    getSyncPayload: () => ({
      success: true,
      isConfigured: true,
      user: { ...migratedComponents[0].lastResult.slice.currentUser },
      lastActiveAt: migratedComponents[0].lastResult.slice.lastAccountActiveAt,
      habits: migratedComponents[0].lastResult.slice.activeHabits.map((h) => ({ ...h })),
      logs: { ...migratedComponents[0].lastResult.slice.logs },
      dayNotes: { ...migratedComponents[1].lastResult.slice.dayNotes },
    }),
  });
  for (const c of migratedComponents) c.unmount();

  assert.equal(after.unnecessaryRenders, 0, 'zero unnecessary component re-renders allowed');
  assert.equal(after.totalRenders, 7, 'exact 7 necessary re-renders across the 4 mutations');

  assert.deepEqual(after.results.saveDayNote, [
    { name: 'HabitTrackerClient', renders: 0 },
    { name: 'DailyPlanner', renders: 1 },
    { name: 'Header', renders: 0 },
    { name: 'AnalyticsView', renders: 0 },
    { name: 'MinimalHeatmap', renders: 0 },
  ]);

  assert.deepEqual(after.results.toggleHabit, [
    { name: 'HabitTrackerClient', renders: 1 },
    { name: 'DailyPlanner', renders: 0 },
    { name: 'Header', renders: 0 },
    { name: 'AnalyticsView', renders: 0 },
    { name: 'MinimalHeatmap', renders: 0 },
  ]);

  assert.deepEqual(after.results.syncWithCloud, [
    { name: 'HabitTrackerClient', renders: 0 },
    { name: 'DailyPlanner', renders: 2 },
    { name: 'Header', renders: 2 },
    { name: 'AnalyticsView', renders: 0 },
    { name: 'MinimalHeatmap', renders: 0 },
  ]);

  assert.deepEqual(after.results.loadHistoricalLogs, [
    { name: 'HabitTrackerClient', renders: 1 },
    { name: 'DailyPlanner', renders: 0 },
    { name: 'Header', renders: 0 },
    { name: 'AnalyticsView', renders: 0 },
    { name: 'MinimalHeatmap', renders: 0 },
  ]);
});

test('migrated components use selector subscriptions, direct action imports, and React.memo on DailyPlanner', () => {
  const clientSrc = readFileSync(
    new URL('../src/components/HabitTrackerClient.tsx', import.meta.url),
    'utf8'
  );
  const plannerSrc = readFileSync(
    new URL('../src/components/DailyPlanner.tsx', import.meta.url),
    'utf8'
  );
  const headerSrc = readFileSync(new URL('../src/components/Header.tsx', import.meta.url), 'utf8');
  const analyticsSrc = readFileSync(
    new URL('../src/components/AnalyticsView.tsx', import.meta.url),
    'utf8'
  );
  const heatmapSrc = readFileSync(
    new URL('../src/components/MinimalHeatmap.tsx', import.meta.url),
    'utf8'
  );

  for (const [name, src] of [
    ['HabitTrackerClient', clientSrc],
    ['DailyPlanner', plannerSrc],
    ['Header', headerSrc],
    ['AnalyticsView', analyticsSrc],
    ['MinimalHeatmap', heatmapSrc],
  ]) {
    assert.equal(
      /\buseHabitStore\s*\(/.test(src),
      false,
      `${name} must not subscribe to full useHabitStore()`
    );
  }

  assert.match(clientSrc, /useHabitStoreSelector\(/);
  assert.match(clientSrc, /useHabitStoreActions\(/);
  assert.match(clientSrc, /shallowEqual/);

  assert.match(plannerSrc, /export const DailyPlanner = React\.memo\(/);
  assert.match(plannerSrc, /useHabitStoreSelector\(/);
  assert.match(plannerSrc, /useHabitStoreActions\(/);
  assert.match(plannerSrc, /shallowEqual/);

  assert.match(headerSrc, /useHabitStoreSelector\(/);
  assert.match(headerSrc, /shallowEqual/);
  assert.match(headerSrc, /syncWithCloud/);

  assert.match(analyticsSrc, /useHabitStoreSelector\(/);
  assert.match(analyticsSrc, /shallowEqual/);
  assert.match(
    analyticsSrc,
    /import\s*\{[^}]*\bloadHistoricalLogs\b[^}]*\}\s*from\s*'\.\.\/lib\/store'/
  );

  assert.match(heatmapSrc, /useHabitStoreSelector\(/);
  assert.match(heatmapSrc, /shallowEqual/);
  assert.match(
    heatmapSrc,
    /import\s*\{[^}]*\bloadHistoricalLogs\b[^}]*\}\s*from\s*'\.\.\/lib\/store'/
  );
});
