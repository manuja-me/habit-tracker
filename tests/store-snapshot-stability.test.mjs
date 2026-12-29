import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test from 'node:test';

const storage = new Map();
let subscriberNotifications = 0;
let subscribed = false;
let resolveCloudSync = null;
let noteWriteResult = { success: true };
let historicalLogsHandler = async () => ({
  success: true,
  isConfigured: true,
  logs: {},
});

globalThis.window = globalThis;
globalThis.BroadcastChannel = class {
  postMessage() {}
};
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
};
globalThis.__testActions = {
  getHabitsAndLogsAction: () =>
    new Promise((resolve) => {
      resolveCloudSync = resolve;
    }),
  getHistoricalHabitLogsAction: (...args) => historicalLogsHandler(...args),
  saveHabitAction: async () => ({ success: true }),
  deleteHabitAction: async () => ({ success: true }),
  saveHabitLogAction: async () => ({ success: true }),
  reorderHabitsAction: async () => ({ success: true }),
  saveDayNoteAction: async () => noteWriteResult,
};
globalThis.__testReact = {
  useEffect: () => {},
  useCallback: (fn) => fn,
  useSyncExternalStore: (subscribe, getSnapshot) => {
    if (!subscribed) {
      subscribed = true;
      subscribe(() => {
        subscriberNotifications++;
      });
    }
    return getSnapshot();
  },
};

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'react') {
      return {
        url: 'data:text/javascript,export const useEffect = globalThis.__testReact.useEffect; export const useCallback = globalThis.__testReact.useCallback; export const useSyncExternalStore = globalThis.__testReact.useSyncExternalStore;',
        shortCircuit: true,
      };
    }
    if (specifier === './server/actions') {
      return {
        url: 'data:text/javascript,export const getHabitsAndLogsAction = (...a) => globalThis.__testActions.getHabitsAndLogsAction(...a); export const getHistoricalHabitLogsAction = (...a) => globalThis.__testActions.getHistoricalHabitLogsAction(...a); export const saveHabitAction = (...a) => globalThis.__testActions.saveHabitAction(...a); export const deleteHabitAction = (...a) => globalThis.__testActions.deleteHabitAction(...a); export const saveHabitLogAction = (...a) => globalThis.__testActions.saveHabitLogAction(...a); export const saveHabitLogsBatchAction = async () => ({ success: true }); export const reorderHabitsAction = (...a) => globalThis.__testActions.reorderHabitsAction(...a); export const saveDayNoteAction = (...a) => globalThis.__testActions.saveDayNoteAction(...a); export const savePausePeriodsAction = async () => ({ success: true });',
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

const { useHabitStore, setCurrentUser, clearLocalUserData } = await import('../src/lib/store.ts');
const { getTodayDateString } = await import('../src/lib/utils/date.ts');
const { calculateHabitStats } = await import('../src/lib/utils/streaks.ts');
const { calculateGamificationProfile } = await import('../src/lib/utils/gamification.ts');

function depsChanged(prev, next) {
  if (!prev || prev.length !== next.length) return true;
  for (let i = 0; i < next.length; i++) {
    if (!Object.is(prev[i], next[i])) return true;
  }
  return false;
}

function createMemoRunner(compute) {
  let lastDeps = null;
  let lastValue;
  let runCount = 0;
  return {
    get(deps, ...args) {
      if (depsChanged(lastDeps, deps)) {
        lastDeps = deps;
        runCount++;
        lastValue = compute(...args);
      }
      return lastValue;
    },
    get count() {
      return runCount;
    },
  };
}

function createEffectRunner(effect) {
  let lastDeps = null;
  let cleanup = null;
  let setupCount = 0;
  let cleanupCount = 0;
  return {
    run(deps) {
      if (depsChanged(lastDeps, deps)) {
        if (cleanup) {
          cleanup();
          cleanupCount++;
        }
        lastDeps = deps;
        setupCount++;
        cleanup = effect() || null;
      }
    },
    get setups() {
      return setupCount;
    },
    get cleanups() {
      return cleanupCount;
    },
  };
}

async function flushMicrotasks() {
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
}

test('store snapshot keeps activeHabits reference stable across note saves, flushes, and no-op cloud syncs', async () => {
  clearLocalUserData();
  storage.clear();
  noteWriteResult = { success: true };

  const user = {
    id: '44444444-4444-4444-8444-444444444444',
    username: 'Casey',
    email: 'casey@example.com',
    avatarUrl: 'https://example.com/avatar.png',
    provider: 'google',
  };
  const today = getTodayDateString();
  const seedHabits = [
    {
      id: 'h-2',
      title: 'Read 20 pages',
      icon: 'book',
      category: 'Mind',
      type: 'boolean',
      nature: 'do',
      target_value: 1,
      unit: '',
      frequency: 'daily',
      target_days: [0, 1, 2, 3, 4, 5, 6],
      archived: false,
      order: 2,
      created_at: `${today}T08:00:00.000Z`,
    },
    {
      id: 'h-1',
      title: 'Morning run',
      icon: 'flame',
      category: 'Health',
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
    {
      id: 'h-archived',
      title: 'Old habit',
      icon: 'star',
      category: 'Other',
      type: 'boolean',
      nature: 'do',
      target_value: 1,
      unit: '',
      frequency: 'daily',
      target_days: [0, 1, 2, 3, 4, 5, 6],
      archived: true,
      order: 1,
      created_at: `${today}T08:00:00.000Z`,
    },
  ];

  // Ensure subscription is registered
  useHabitStore();
  setCurrentUser(user);

  const initialSync = useHabitStore().syncWithCloud(false);
  resolveCloudSync({
    success: true,
    isConfigured: true,
    user: { ...user },
    lastActiveAt: '2026-12-25T10:00:00.000Z',
    habits: seedHabits,
    logs: {},
    dayNotes: {},
  });
  await initialSync;

  const baselineStore = useHabitStore();
  const baselineHabits = baselineStore.habits;
  const baselineUser = baselineStore.currentUser;

  assert.deepEqual(
    baselineHabits.map((h) => h.id),
    ['h-1', 'h-2'],
    'activeHabits excludes archived habits and sorts by order'
  );
  assert.strictEqual(
    baselineUser,
    user,
    'identical user object from cloud sync preserves currentUser reference'
  );

  // Track downstream memos & reminder effect exactly like src/app/page.tsx
  let statsCalcCalls = 0;
  let gamificationCalcCalls = 0;

  const statsMapMemo = createMemoRunner((habits, logs) => {
    const map = {};
    for (const h of habits) {
      statsCalcCalls++;
      map[h.id] = calculateHabitStats(h, logs);
    }
    return map;
  });

  const gamificationMemo = createMemoRunner((habits, logs, currentStatsMap) => {
    gamificationCalcCalls++;
    return calculateGamificationProfile(habits, logs, getTodayDateString(), currentStatsMap);
  });

  const reminderEffect = createEffectRunner(() => () => {});

  const runPageDerivedWork = (store, selectedDate) => {
    const currentStatsMap = statsMapMemo.get([store.habits, store.logs], store.habits, store.logs);
    const currentProfile = gamificationMemo.get(
      [store.habits, store.logs, currentStatsMap],
      store.habits,
      store.logs,
      currentStatsMap
    );
    reminderEffect.run([true, store.habits, store.logs]);
    // selectedDate only drives daily due checks, not statsMap or gamificationProfile
    return { selectedDate, currentStatsMap, currentProfile };
  };

  // Initial render pass
  runPageDerivedWork(useHabitStore(), today);
  assert.equal(statsCalcCalls, 2);
  assert.equal(gamificationCalcCalls, 1);
  assert.equal(reminderEffect.setups, 1);
  assert.equal(reminderEffect.cleanups, 0);

  // 1. saveDayNote + flushPendingWrites must keep habits === baselineHabits
  subscriberNotifications = 0;
  useHabitStore().saveDayNote(today, 'Focus on deep work');
  assert.equal(useHabitStore().dayNotes[today], 'Focus on deep work');
  assert.strictEqual(
    useHabitStore().habits,
    baselineHabits,
    'saveDayNote must preserve strict reference equality on habits'
  );
  assert.equal(subscriberNotifications, 1, 'saveDayNote emits a single snapshot for dayNotes');

  await flushMicrotasks();
  assert.strictEqual(
    useHabitStore().habits,
    baselineHabits,
    'flushPendingWrites must preserve strict reference equality on habits'
  );
  assert.equal(
    subscriberNotifications,
    1,
    'successful flushPendingWrites with unchanged syncError must not emit a redundant snapshot'
  );

  runPageDerivedWork(useHabitStore(), today);
  assert.equal(statsCalcCalls, 2, 'note save + flush must not recompute calculateHabitStats');
  assert.equal(
    gamificationCalcCalls,
    1,
    'note save + flush must not recompute calculateGamificationProfile'
  );
  assert.equal(
    reminderEffect.setups,
    1,
    'note save + flush must not re-register the reminder interval'
  );
  assert.equal(
    reminderEffect.cleanups,
    0,
    'note save + flush must not tear down the reminder interval'
  );

  // 2. No-op background executeCloudSync must emit 0 notifications and preserve references
  // Bypass the 3.5s local-mutation cooldown by advancing Date.now temporarily
  const realDateNow = Date.now;
  Date.now = () => realDateNow() + 10_000;
  try {
    subscriberNotifications = 0;
    const bgSync = useHabitStore().syncWithCloud(true);
    resolveCloudSync({
      success: true,
      isConfigured: true,
      user: { ...user },
      lastActiveAt: '2026-12-25T10:00:00.000Z',
      habits: seedHabits.map((h) => ({ ...h })),
      logs: {},
      dayNotes: { [today]: 'Focus on deep work' },
    });
    await bgSync;
  } finally {
    Date.now = realDateNow;
  }

  assert.strictEqual(
    useHabitStore().habits,
    baselineHabits,
    'no-op background sync must preserve strict reference equality on habits'
  );
  assert.strictEqual(
    useHabitStore().currentUser,
    baselineUser,
    'no-op background sync must preserve currentUser reference when user fields match'
  );
  assert.equal(
    subscriberNotifications,
    0,
    'no-op background sync must skip emitting a new snapshot and notifying listeners'
  );

  runPageDerivedWork(useHabitStore(), today);
  assert.equal(statsCalcCalls, 2, 'no-op sync must not recompute calculateHabitStats');
  assert.equal(gamificationCalcCalls, 1, 'no-op sync must not recompute gamificationProfile');
  assert.equal(reminderEffect.setups, 1, 'no-op sync must not re-register reminder interval');
  assert.equal(reminderEffect.cleanups, 0, 'no-op sync must not tear down reminder interval');

  // 3. Foreground no-op sync toggles isSyncing but still preserves habits === baselineHabits
  const fgSync = useHabitStore().syncWithCloud(false);
  assert.strictEqual(
    useHabitStore().habits,
    baselineHabits,
    'foreground sync start must preserve habits reference'
  );
  resolveCloudSync({
    success: true,
    isConfigured: true,
    user: { ...user },
    lastActiveAt: '2026-12-25T10:00:00.000Z',
    habits: seedHabits.map((h) => ({ ...h })),
    logs: {},
    dayNotes: { [today]: 'Focus on deep work' },
  });
  await fgSync;
  assert.strictEqual(
    useHabitStore().habits,
    baselineHabits,
    'foreground no-op sync completion must preserve habits reference'
  );
  runPageDerivedWork(useHabitStore(), today);
  assert.equal(statsCalcCalls, 2);
  assert.equal(gamificationCalcCalls, 1);
  assert.equal(reminderEffect.setups, 1);
  assert.equal(reminderEffect.cleanups, 0);

  // 4. Changing selectedDate must not invoke calculateHabitStats or calculateGamificationProfile
  const latestStore = useHabitStore();
  runPageDerivedWork(latestStore, '2026-12-24');
  runPageDerivedWork(latestStore, '2026-12-20');
  runPageDerivedWork(latestStore, '2026-12-26');
  assert.equal(statsCalcCalls, 2, 'date navigation must not recompute calculateHabitStats');
  assert.equal(
    gamificationCalcCalls,
    1,
    'date navigation must not recompute calculateGamificationProfile'
  );

  // 5. Real habit mutation MUST update activeHabits with a new reference
  await useHabitStore().addHabit({
    title: 'Meditate',
    icon: 'sun',
    category: 'Mind',
    type: 'boolean',
    nature: 'do',
    target_value: 1,
    unit: '',
    frequency: 'daily',
    target_days: [0, 1, 2, 3, 4, 5, 6],
  });
  await flushMicrotasks();

  const updatedHabits = useHabitStore().habits;
  assert.notStrictEqual(
    updatedHabits,
    baselineHabits,
    'adding a habit must emit a new activeHabits reference'
  );
  assert.equal(updatedHabits.length, 3);
  assert.equal(updatedHabits[2].title, 'Meditate');
});

test('page.tsx decouples gamificationProfile from selectedDate and passes statsMap to AnalyticsView and MinimalHeatmap with fallback', () => {
  const pageSrc = readFileSync(
    new URL('../src/components/HabitTrackerClient.tsx', import.meta.url),
    'utf8'
  );
  const analyticsSrc = readFileSync(
    new URL('../src/components/AnalyticsView.tsx', import.meta.url),
    'utf8'
  );
  const heatmapSrc = readFileSync(
    new URL('../src/components/MinimalHeatmap.tsx', import.meta.url),
    'utf8'
  );

  // page.tsx: gamificationProfile uses getTodayDateString() and omits selectedDate from deps
  const gamificationBlock = pageSrc.match(
    /const gamificationProfile = useMemo\(\(\) => \{[\s\S]*?\}, \[([^\]]+)\]\);/
  );
  assert.ok(gamificationBlock, 'expected gamificationProfile useMemo in page.tsx');
  assert.ok(
    gamificationBlock[0].includes('getTodayDateString()'),
    'gamificationProfile should pass getTodayDateString() instead of selectedDate'
  );
  assert.ok(
    !gamificationBlock[1].includes('selectedDate'),
    'gamificationProfile dependency array must not include selectedDate'
  );

  // page.tsx passes statsMap to both MinimalHeatmap and AnalyticsView
  assert.match(pageSrc, /<MinimalHeatmap[^>]*statsMap=\{statsMap\}/);
  assert.match(pageSrc, /<AnalyticsView[\s\S]*?statsMap=\{statsMap\}/);

  // AnalyticsView accepts optional statsMap and falls back to calculateHabitStats
  assert.match(analyticsSrc, /statsMap\?:\s*Record<string,\s*HabitStats>/);
  assert.ok(
    analyticsSrc.includes('statsMap?.[habit.id] ?? calculateHabitStats(habit, logs)'),
    'AnalyticsView must reuse statsMap[habit.id] and fall back to calculateHabitStats'
  );

  // MinimalHeatmap accepts optional statsMap and falls back to calculateHabitStats
  assert.match(heatmapSrc, /statsMap\?:\s*Record<string,\s*HabitStats>/);
  assert.ok(
    heatmapSrc.includes('statsMap?.[habit.id] ?? calculateHabitStats(habit, logs)'),
    'MinimalHeatmap must reuse statsMap[habit.id] and fall back to calculateHabitStats'
  );
});

test('no-op toggleHabit and saveHabitLogsBatch preserve logs reference identity and repeated batch keys compose sequentially', async () => {
  clearLocalUserData();
  storage.clear();

  const user = {
    id: '66666666-6666-4666-8666-666666666666',
    username: 'BatchTester',
    email: 'batch@example.com',
    avatarUrl: null,
    provider: 'email',
  };
  const today = getTodayDateString();
  const [y, m, d] = today.split('-').map(Number);
  const tomorrowDate = new Date(y, m - 1, d + 1);
  const tomorrow = `${tomorrowDate.getFullYear()}-${String(tomorrowDate.getMonth() + 1).padStart(2, '0')}-${String(tomorrowDate.getDate()).padStart(2, '0')}`;
  const habit = {
    id: 'h-batch-1',
    title: 'Drink water',
    icon: 'droplet',
    category: 'Health',
    type: 'boolean',
    nature: 'do',
    target_value: 1,
    unit: '',
    frequency: 'daily',
    target_days: [0, 1, 2, 3, 4, 5, 6],
    archived: false,
    order: 0,
    created_at: `${today}T08:00:00.000Z`,
  };

  useHabitStore();
  setCurrentUser(user);
  const initialSync = useHabitStore().syncWithCloud(false);
  resolveCloudSync({
    success: true,
    isConfigured: true,
    user: { ...user },
    lastActiveAt: '2026-12-25T10:00:00.000Z',
    habits: [habit],
    logs: {},
    dayNotes: {},
  });
  await initialSync;

  const baselineLogs = useHabitStore().logs;
  subscriberNotifications = 0;

  // No-op toggleHabit calls (missing habit and out-of-bounds skipped date)
  await useHabitStore().toggleHabit('missing-habit', today, true, 1);
  await useHabitStore().toggleHabit(habit.id, tomorrow, false, 0, 'skipped');
  assert.strictEqual(
    useHabitStore().logs,
    baselineLogs,
    'no-op toggleHabit must preserve logs reference identity'
  );
  assert.equal(subscriberNotifications, 0, 'no-op toggleHabit must not notify subscribers');

  // No-op saveHabitLogsBatch calls (empty array and all-invalid entries)
  await useHabitStore().saveHabitLogsBatch([]);
  await useHabitStore().saveHabitLogsBatch([
    { habitId: 'missing-habit', dateStr: today, completed: true },
    { habitId: habit.id, dateStr: tomorrow, completed: false, value: 0, status: 'skipped' },
  ]);
  assert.strictEqual(
    useHabitStore().logs,
    baselineLogs,
    'no-op saveHabitLogsBatch must preserve logs reference identity'
  );
  assert.equal(subscriberNotifications, 0, 'no-op saveHabitLogsBatch must not notify subscribers');

  // Repeated keys in one batch compose sequentially in a single snapshot update
  await useHabitStore().saveHabitLogsBatch([
    { habitId: habit.id, dateStr: today },
    { habitId: habit.id, dateStr: today },
  ]);
  await flushMicrotasks();

  const key = `${habit.id}_${today}`;
  assert.notStrictEqual(useHabitStore().logs, baselineLogs);
  assert.equal(
    subscriberNotifications,
    1,
    'saveHabitLogsBatch with repeated keys must emit a single snapshot update'
  );
  assert.equal(useHabitStore().logs[key]?.completed, false);
  assert.equal(useHabitStore().logs[key]?.status, 'incomplete');
  assert.equal(useHabitStore().logs[key]?.value, 0);
});

test('loadHistoricalLogs emits one notification on start and one on completion/failure, and zero when already loaded', async () => {
  clearLocalUserData();
  storage.clear();

  const user = {
    id: '77777777-7777-4777-8777-777777777777',
    username: 'HistoryTester',
    email: 'history@example.com',
    avatarUrl: null,
    provider: 'email',
  };
  const today = getTodayDateString();
  const habit = {
    id: 'h-hist-1',
    title: 'Walk',
    icon: 'footprints',
    category: 'Health',
    type: 'boolean',
    nature: 'do',
    target_value: 1,
    unit: '',
    frequency: 'daily',
    target_days: [0, 1, 2, 3, 4, 5, 6],
    archived: false,
    order: 0,
    created_at: `${today}T08:00:00.000Z`,
  };

  useHabitStore();
  setCurrentUser(user);
  const initialSync = useHabitStore().syncWithCloud(false);
  resolveCloudSync({
    success: true,
    isConfigured: true,
    user: { ...user },
    lastActiveAt: '2026-12-25T10:00:00.000Z',
    habits: [habit],
    logs: {},
    dayNotes: {},
  });
  await initialSync;

  assert.equal(useHabitStore().isLoadingHistory, false);
  assert.equal(useHabitStore().historyError, null);
  assert.equal(useHabitStore().isHistoryLoaded, false);

  try {
    // 1. Failed fetch (success: false) notifies on start and once on failure with historyError
    let resolveHistory = null;
    historicalLogsHandler = () =>
      new Promise((resolve) => {
        resolveHistory = resolve;
      });

    subscriberNotifications = 0;
    const failedLoad = useHabitStore().loadHistoricalLogs();
    assert.equal(
      subscriberNotifications,
      1,
      'starting loadHistoricalLogs must emit one notification for isLoadingHistory=true'
    );
    assert.equal(useHabitStore().isLoadingHistory, true);
    resolveHistory({ success: false, isConfigured: true, logs: {} });
    await failedLoad;
    assert.equal(
      subscriberNotifications,
      2,
      'failed loadHistoricalLogs must emit one completion notification'
    );
    assert.equal(useHabitStore().isLoadingHistory, false);
    assert.equal(useHabitStore().isHistoryLoaded, false);
    assert.ok(useHabitStore().historyError);

    // 2. Unconfigured fetch (isConfigured: false) notifies on start and once on completion
    historicalLogsHandler = () =>
      new Promise((resolve) => {
        resolveHistory = resolve;
      });

    subscriberNotifications = 0;
    const unconfiguredLoad = useHabitStore().loadHistoricalLogs();
    assert.equal(subscriberNotifications, 1);
    assert.equal(useHabitStore().historyError, null);
    resolveHistory({ success: true, isConfigured: false, logs: {} });
    await unconfiguredLoad;
    assert.equal(
      subscriberNotifications,
      2,
      'unconfigured loadHistoricalLogs must emit one completion notification'
    );
    assert.equal(useHabitStore().isLoadingHistory, false);
    assert.equal(useHabitStore().isHistoryLoaded, false);
    assert.ok(useHabitStore().historyError);

    // 3. Rejected fetch notifies on start and once on rejection
    let rejectHistory = null;
    historicalLogsHandler = () =>
      new Promise((_, reject) => {
        rejectHistory = reject;
      });

    subscriberNotifications = 0;
    const rejectedLoad = useHabitStore().loadHistoricalLogs();
    assert.equal(subscriberNotifications, 1);
    rejectHistory(new Error('network error'));
    await rejectedLoad;
    assert.equal(
      subscriberNotifications,
      2,
      'rejected loadHistoricalLogs must emit one completion notification'
    );
    assert.equal(useHabitStore().isLoadingHistory, false);
    assert.equal(useHabitStore().isHistoryLoaded, false);
    assert.ok(useHabitStore().historyError);

    // 4. Successful fetch emits one notification on start and one on completion
    historicalLogsHandler = () =>
      new Promise((resolve) => {
        resolveHistory = resolve;
      });

    subscriberNotifications = 0;
    const successLoad = useHabitStore().loadHistoricalLogs();
    assert.equal(
      subscriberNotifications,
      1,
      'in-flight loadHistoricalLogs must emit one notification for isLoadingHistory=true'
    );
    resolveHistory({ success: true, isConfigured: true, logs: {} });
    await successLoad;
    assert.equal(
      subscriberNotifications,
      2,
      'successful loadHistoricalLogs must emit exactly one completion notification'
    );
    assert.equal(useHabitStore().isLoadingHistory, false);
    assert.equal(useHabitStore().historyError, null);
    assert.equal(useHabitStore().isHistoryLoaded, true);

    // 5. Subsequent call once loaded is a no-op with zero notifications
    subscriberNotifications = 0;
    await useHabitStore().loadHistoricalLogs();
    assert.equal(subscriberNotifications, 0);
  } finally {
    historicalLogsHandler = async () => ({
      success: true,
      isConfigured: true,
      logs: {},
    });
  }
});
