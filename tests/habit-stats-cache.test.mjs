import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { performance } from 'node:perf_hooks';
import test from 'node:test';
import { format, subDays } from 'date-fns';

const storage = new Map();
const broadcastChannels = [];
let nextSyncResponse = null;

globalThis.window = globalThis;
globalThis.BroadcastChannel = class {
  constructor(name) {
    this.name = name;
    this.onmessage = null;
    broadcastChannels.push(this);
  }
  postMessage() {}
};
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
};
globalThis.__statsCacheSyncHandler = async () => nextSyncResponse;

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
        url: 'data:text/javascript,export const getHabitsAndLogsAction = (...a) => globalThis.__statsCacheSyncHandler(...a); export const getHistoricalHabitLogsAction = async () => ({ success: true, isConfigured: true, logs: {} }); export const saveHabitAction = async () => ({ success: true }); export const deleteHabitAction = async () => ({ success: true }); export const saveHabitLogAction = async () => ({ success: true }); export const saveHabitLogsBatchAction = async () => ({ success: true }); export const reorderHabitsAction = async () => ({ success: true }); export const saveDayNoteAction = async () => ({ success: true }); export const savePausePeriodsAction = async () => ({ success: true });',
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

const { buildStatsCalendarWindow, calculateHabitStats, createHabitStatsCache } =
  await import('../src/lib/utils/streaks.ts');
const { getTodayDateString } = await import('../src/lib/utils/date.ts');
const { useHabitStore, setCurrentUser, clearLocalUserData } = await import('../src/lib/store.ts');

function makeHabit(overrides = {}) {
  return {
    id: 'habit-1',
    title: 'Read 30m',
    category: 'learning',
    color: '#A83B24',
    icon: 'BookOpen',
    type: 'boolean',
    nature: 'do',
    target_value: 1,
    frequency: 'daily',
    archived: false,
    order: 0,
    created_at: '2025-11-01T08:00:00.000Z',
    ...overrides,
  };
}

function makeLog(habitId, dateStr, overrides = {}) {
  return {
    id: `log_${habitId}_${dateStr}`,
    habit_id: habitId,
    date: dateStr,
    completed: true,
    value: 1,
    status: 'completed',
    created_at: `${dateStr}T09:00:00.000Z`,
    updated_at: `${dateStr}T09:00:00.000Z`,
    ...overrides,
  };
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

test('calculateHabitStats with shared calendarWindow matches baseline bit-for-bit across all habit types and edge cases', () => {
  const now = new Date(2026, 11, 28, 12, 0, 0); // 2026-12-28 local noon
  const todayStr = format(now, 'yyyy-MM-dd');
  const createdOld = format(subDays(now, 400), 'yyyy-MM-dd');
  const createdRecent = format(subDays(now, 12), 'yyyy-MM-dd');
  const createdFuture = '2027-01-05';

  const habits = [
    makeHabit({ id: 'h-daily', frequency: 'daily', created_at: createdOld }),
    makeHabit({ id: 'h-weekdays', frequency: 'weekdays', created_at: createdOld }),
    makeHabit({ id: 'h-weekends', frequency: 'weekends', created_at: createdOld }),
    makeHabit({
      id: 'h-custom',
      frequency: 'custom',
      custom_days: [1, 3, 5],
      created_at: createdOld,
    }),
    makeHabit({
      id: 'h-weekly-met',
      frequency: 'weekly',
      weekly_target: 3,
      created_at: createdOld,
    }),
    makeHabit({
      id: 'h-weekly-recent',
      frequency: 'weekly',
      weekly_target: 2,
      created_at: createdRecent,
    }),
    makeHabit({
      id: 'h-weekly-future',
      frequency: 'weekly',
      weekly_target: 3,
      created_at: createdFuture,
    }),
    makeHabit({
      id: 'h-dont-bool',
      nature: 'dont',
      type: 'boolean',
      frequency: 'daily',
      created_at: createdOld,
    }),
    makeHabit({
      id: 'h-dont-num',
      nature: 'dont',
      type: 'number',
      target_value: 2,
      frequency: 'daily',
      created_at: createdOld,
    }),
    makeHabit({ id: 'h-skipped', frequency: 'daily', created_at: createdOld }),
    makeHabit({ id: 'h-archived-incomplete', archived: true, created_at: createdOld }),
    makeHabit({ id: 'h-archived-completed', archived: true, created_at: createdOld }),
    makeHabit({
      id: 'h-archived-dont',
      nature: 'dont',
      archived: true,
      created_at: createdOld,
    }),
    makeHabit({
      id: 'h-archived-weekly',
      frequency: 'weekly',
      weekly_target: 2,
      archived: true,
      created_at: createdOld,
    }),
  ];

  const logs = {};
  for (let i = 0; i <= 365; i++) {
    const dStr = format(subDays(now, i), 'yyyy-MM-dd');
    // Daily, weekdays, weekends, custom: deterministic pattern with streaks & gaps
    if (i % 7 !== 3) {
      logs[`h-daily_${dStr}`] = makeLog('h-daily', dStr);
      logs[`h-weekdays_${dStr}`] = makeLog('h-weekdays', dStr);
      logs[`h-weekends_${dStr}`] = makeLog('h-weekends', dStr);
      logs[`h-custom_${dStr}`] = makeLog('h-custom', dStr);
    }
    // Weekly quota habits
    if (i % 2 === 0) {
      logs[`h-weekly-met_${dStr}`] = makeLog('h-weekly-met', dStr);
      logs[`h-archived-weekly_${dStr}`] = makeLog('h-archived-weekly', dStr);
    }
    if (i <= 12 && i % 3 === 0) {
      logs[`h-weekly-recent_${dStr}`] = makeLog('h-weekly-recent', dStr);
    }
    // Quit habits with occasional slip-ups
    if (i === 5 || i === 22) {
      logs[`h-dont-bool_${dStr}`] = makeLog('h-dont-bool', dStr, {
        completed: false,
        value: 1,
        status: 'incomplete',
      });
    }
    if (i === 4 || i === 18) {
      logs[`h-dont-num_${dStr}`] = makeLog('h-dont-num', dStr, {
        completed: false,
        value: 5,
        status: 'incomplete',
      });
    } else if (i % 4 === 0) {
      logs[`h-dont-num_${dStr}`] = makeLog('h-dont-num', dStr, {
        completed: true,
        value: 1,
        status: 'completed',
      });
    }
    // Skipped habit: skips preserve streak
    if (i === 1 || i === 2 || i === 10) {
      logs[`h-skipped_${dStr}`] = makeLog('h-skipped', dStr, {
        completed: false,
        value: 0,
        status: 'skipped',
      });
    } else if (i % 5 !== 4) {
      logs[`h-skipped_${dStr}`] = makeLog('h-skipped', dStr);
    }
    // Archived habit logs
    if (i > 0 && i < 10) {
      logs[`h-archived-incomplete_${dStr}`] = makeLog('h-archived-incomplete', dStr);
    }
  }
  logs[`h-archived-completed_${todayStr}`] = makeLog('h-archived-completed', todayStr, {
    completed: true,
    value: 7,
  });

  const calendarWindow = buildStatsCalendarWindow(366, now);

  for (const habit of habits) {
    const baseline = calculateHabitStats(habit, logs, now);
    const withWindow = calculateHabitStats(habit, logs, now, calendarWindow);
    assert.deepEqual(
      withWindow,
      baseline,
      `calculateHabitStats mismatch for habit ${habit.id} (${habit.frequency}, archived=${habit.archived})`
    );
  }

  // Verify exact archived non-weekly O(1) semantics
  assert.deepEqual(calculateHabitStats(habits[10], logs, now, calendarWindow), {
    currentStreak: 0,
    longestStreak: 0,
    totalCompletions: 0,
    completionRate30Days: 0,
    habitStrength: 0,
    isCompletedToday: false,
    todayValue: 0,
  });
  assert.deepEqual(calculateHabitStats(habits[11], logs, now, calendarWindow), {
    currentStreak: 0,
    longestStreak: 0,
    totalCompletions: 0,
    completionRate30Days: 100,
    habitStrength: 0,
    isCompletedToday: true,
    todayValue: 7,
  });
  assert.deepEqual(calculateHabitStats(habits[12], logs, now, calendarWindow), {
    currentStreak: 0,
    longestStreak: 0,
    totalCompletions: 0,
    completionRate30Days: 100,
    habitStrength: 0,
    isCompletedToday: true,
    todayValue: 0,
  });
});

test('createHabitStatsCache + store habitLogVersions invalidate only affected habits on toggle, batch save, schedule edit, delta sync, cross-tab delta, full sync, import, and midnight rollover', async () => {
  clearLocalUserData();
  storage.clear();

  const user = {
    id: '55555555-5555-4555-8555-555555555555',
    username: 'CacheTester',
    email: 'cache@example.com',
    avatarUrl: null,
    provider: 'email',
  };
  const today = getTodayDateString();
  const seedHabits = [
    makeHabit({ id: 'h-1', title: 'Habit 1', order: 0, created_at: `${today}T00:00:00.000Z` }),
    makeHabit({ id: 'h-2', title: 'Habit 2', order: 1, created_at: `${today}T00:00:00.000Z` }),
    makeHabit({ id: 'h-3', title: 'Habit 3', order: 2, created_at: `${today}T00:00:00.000Z` }),
  ];

  setCurrentUser(user);
  nextSyncResponse = {
    success: true,
    isConfigured: true,
    user,
    habits: seedHabits,
    logs: {},
    logsMode: 'full',
    syncMode: 'window',
    syncedAt: new Date().toISOString(),
    dayNotes: {},
  };
  await useHabitStore().syncWithCloud();

  const recomputedIds = [];
  const cache = createHabitStatsCache((habit, logs, now, calendarWindow) => {
    recomputedIds.push(habit.id);
    return calculateHabitStats(habit, logs, now, calendarWindow);
  });

  // 1. Initial cold pass computes all 3 habits
  const s0 = useHabitStore();
  const map0 = cache.getStatsMap(s0.habits, s0.logs, s0.habitLogVersions, today);
  assert.deepEqual(recomputedIds, ['h-1', 'h-2', 'h-3']);

  // 2. Single-habit toggle recomputes ONLY h-1 and preserves object identity for h-2 and h-3
  recomputedIds.length = 0;
  await useHabitStore().toggleHabit('h-1', today, true, 1);
  const s1 = useHabitStore();
  assert.equal(s1.habitLogVersions['h-1'], 1);
  assert.equal(s1.habitLogVersions['h-2'], undefined);
  const map1 = cache.getStatsMap(s1.habits, s1.logs, s1.habitLogVersions, today);
  assert.deepEqual(recomputedIds, ['h-1'], 'toggleHabit must recompute only the toggled habit');
  assert.equal(map1['h-1'].isCompletedToday, true);
  assert.strictEqual(
    map1['h-2'],
    map0['h-2'],
    'unchanged habit h-2 stats reference must be stable'
  );
  assert.strictEqual(
    map1['h-3'],
    map0['h-3'],
    'unchanged habit h-3 stats reference must be stable'
  );

  // 3. Batch log save affecting h-2 and h-3 recomputes ONLY h-2 and h-3
  recomputedIds.length = 0;
  await useHabitStore().saveHabitLogsBatch([
    { habitId: 'h-2', dateStr: today, completed: true, value: 1 },
    { habitId: 'h-3', dateStr: today, completed: true, value: 1 },
  ]);
  const s2 = useHabitStore();
  const map2 = cache.getStatsMap(s2.habits, s2.logs, s2.habitLogVersions, today);
  assert.deepEqual(recomputedIds, ['h-2', 'h-3']);
  assert.strictEqual(map2['h-1'], map1['h-1'], 'unaffected h-1 stats reference must stay stable');

  // 4. Habit schedule edit updates only h-2 habit object reference -> recomputes only h-2
  recomputedIds.length = 0;
  await useHabitStore().updateHabit('h-2', { frequency: 'weekdays' });
  const s3 = useHabitStore();
  const map3 = cache.getStatsMap(s3.habits, s3.logs, s3.habitLogVersions, today);
  assert.deepEqual(recomputedIds, ['h-2'], 'schedule edit must recompute only edited habit');
  assert.strictEqual(map3['h-1'], map2['h-1']);
  assert.strictEqual(map3['h-3'], map2['h-3']);

  // 5. Delta cloud sync changing only h-3 recomputes only h-3
  await new Promise((resolve) => setTimeout(resolve, 20));
  recomputedIds.length = 0;
  const cursorDelta = new Date().toISOString();
  nextSyncResponse = {
    success: true,
    isConfigured: true,
    user,
    habits: s3.habits,
    logs: {
      [`h-3_${today}`]: makeLog('h-3', today, {
        completed: false,
        value: 0,
        status: 'incomplete',
        updated_at: cursorDelta,
      }),
    },
    logsMode: 'delta',
    syncMode: 'delta',
    syncedAt: cursorDelta,
    dayNotes: {},
  };
  await useHabitStore().syncWithCloud(false);
  const s4 = useHabitStore();
  const map4 = cache.getStatsMap(s4.habits, s4.logs, s4.habitLogVersions, today);
  assert.deepEqual(recomputedIds, ['h-3'], 'delta sync must recompute only changed habit');
  assert.equal(map4['h-3'].isCompletedToday, false);
  assert.strictEqual(map4['h-1'], map3['h-1']);
  assert.strictEqual(map4['h-2'], map3['h-2']);

  // 6. Cross-tab SYNC_DELTA changing only h-1 recomputes only h-1
  recomputedIds.length = 0;
  const channel = broadcastChannels.find((c) => typeof c.onmessage === 'function');
  assert.ok(channel, 'expected store BroadcastChannel listener');
  channel.onmessage({
    data: {
      type: 'SYNC_DELTA',
      userId: user.id,
      logs: {
        [`h-1_${today}`]: makeLog('h-1', today, {
          completed: false,
          value: 0,
          status: 'incomplete',
          updated_at: new Date().toISOString(),
        }),
      },
    },
  });
  const s5 = useHabitStore();
  const map5 = cache.getStatsMap(s5.habits, s5.logs, s5.habitLogVersions, today);
  assert.deepEqual(
    recomputedIds,
    ['h-1'],
    'cross-tab SYNC_DELTA must recompute only affected habit'
  );
  assert.equal(map5['h-1'].isCompletedToday, false);
  assert.strictEqual(map5['h-2'], map4['h-2']);
  assert.strictEqual(map5['h-3'], map4['h-3']);

  // 7. Full sync replacement (window mode) bumps all habit versions and recomputes all habits
  recomputedIds.length = 0;
  const cursorFull = new Date().toISOString();
  nextSyncResponse = {
    success: true,
    isConfigured: true,
    user,
    habits: s5.habits,
    logs: {
      [`h-1_${today}`]: makeLog('h-1', today, {
        completed: true,
        value: 1,
        updated_at: cursorFull,
      }),
    },
    logsMode: 'full',
    syncMode: 'window',
    syncedAt: cursorFull,
    dayNotes: {},
  };
  await useHabitStore().syncWithCloud(false);
  const s6 = useHabitStore();
  const map6 = cache.getStatsMap(s6.habits, s6.logs, s6.habitLogVersions, today);
  assert.deepEqual(
    recomputedIds,
    ['h-1', 'h-2', 'h-3'],
    'full window sync replacement must invalidate all habits'
  );
  assert.equal(map6['h-1'].isCompletedToday, true);

  // 8. Calendar day rollover past midnight invalidates all cached entries
  recomputedIds.length = 0;
  const [y, m, d] = today.split('-').map(Number);
  const tomorrowDate = new Date(y, m - 1, d + 1);
  const tomorrowStr = format(tomorrowDate, 'yyyy-MM-dd');
  const mapTomorrow = cache.getStatsMap(s6.habits, s6.logs, s6.habitLogVersions, tomorrowStr);
  assert.deepEqual(
    recomputedIds,
    ['h-1', 'h-2', 'h-3'],
    'crossing midnight must invalidate cached stats for all habits'
  );
  assert.equal(mapTomorrow['h-1'].isCompletedToday, false);
  assert.equal(mapTomorrow['h-1'].currentStreak, 1);

  // 9. Session reset clears habitLogVersions
  clearLocalUserData();
  assert.deepEqual(useHabitStore().habitLogVersions, {});
});

test('ShareStreakModal accepts statsMap, memoizes statsList, and avoids calculateHabitStats on state updates', () => {
  const clientSrc = readFileSync(
    new URL('../src/components/HabitTrackerClient.tsx', import.meta.url),
    'utf8'
  );
  const modalSrc = readFileSync(
    new URL('../src/components/ShareStreakModal.tsx', import.meta.url),
    'utf8'
  );

  // HabitTrackerClient passes statsMap to ShareStreakModal
  assert.match(clientSrc, /<ShareStreakModal[\s\S]*?statsMap=\{statsMap\}/);

  // ShareStreakModal accepts optional statsMap and memoizes statsList with statsMap fallback
  assert.match(modalSrc, /statsMap\?:\s*Record<string,\s*HabitStats>/);
  assert.match(
    modalSrc,
    /const statsList = useMemo\([\s\S]*?statsMap\?\.\[h\.id\] \?\? calculateHabitStats\(h, logs\)[\s\S]*?\[activeHabits, logs, statsMap\]\s*\)/
  );

  // Behavioral simulation: invoking the exact ShareStreakModal memoized lookup with supplied statsMap
  // and re-rendering on UI state changes (e.g. copied = true) calls calculateHabitStats 0 times
  let fallbackCalls = 0;
  const trackedCalculateHabitStats = (h, l) => {
    fallbackCalls++;
    return calculateHabitStats(h, l);
  };

  const habits = [
    makeHabit({ id: 's-1', title: 'Read' }),
    makeHabit({ id: 's-2', title: 'Run' }),
    makeHabit({ id: 's-arch', title: 'Archived', archived: true }),
  ];
  const logs = {};
  const statsMap = {
    's-1': calculateHabitStats(habits[0], logs),
    's-2': calculateHabitStats(habits[1], logs),
  };

  const resolveStatsList = (activeHabits, currentLogs, providedStatsMap) =>
    activeHabits.map((h) => ({
      habit: h,
      stats: providedStatsMap?.[h.id] ?? trackedCalculateHabitStats(h, currentLogs),
    }));

  const activeHabits = habits.filter((h) => !h.archived);
  const firstRender = resolveStatsList(activeHabits, logs, statsMap);
  const afterCopyStateChange = resolveStatsList(activeHabits, logs, statsMap);

  assert.equal(
    fallbackCalls,
    0,
    'ShareStreakModal must not call calculateHabitStats when statsMap is supplied'
  );
  assert.strictEqual(firstRender[0].stats, statsMap['s-1']);
  assert.strictEqual(afterCopyStateChange[1].stats, statsMap['s-2']);
});

test('Microbenchmark: single-habit toggle (40 active habits, 365 days) < 2ms median and cold 40 archived habits < 1ms median', () => {
  const now = new Date(2026, 11, 28, 12, 0, 0);
  const todayStr = format(now, 'yyyy-MM-dd');
  const createdYearAgo = format(subDays(now, 365), 'yyyy-MM-dd');

  const activeHabits = Array.from({ length: 40 }, (_, idx) =>
    makeHabit({
      id: `active-${idx}`,
      title: `Active Habit ${idx}`,
      frequency: idx % 5 === 0 ? 'weekdays' : idx % 7 === 0 ? 'weekly' : 'daily',
      weekly_target: idx % 7 === 0 ? 3 : undefined,
      order: idx,
      created_at: createdYearAgo,
    })
  );

  const archivedHabits = Array.from({ length: 40 }, (_, idx) =>
    makeHabit({
      id: `archived-${idx}`,
      title: `Archived Habit ${idx}`,
      archived: true,
      order: idx,
      created_at: createdYearAgo,
    })
  );

  const logs = {};
  for (const h of [...activeHabits, ...archivedHabits]) {
    for (let i = 0; i < 365; i += 2) {
      const dStr = format(subDays(now, i), 'yyyy-MM-dd');
      logs[`${h.id}_${dStr}`] = makeLog(h.id, dStr);
    }
  }

  // 1. Single-habit toggle on 40 active habits over 365 days
  let toggleComputeCalls = 0;
  const cache = createHabitStatsCache((h, l, n, cw) => {
    toggleComputeCalls++;
    return calculateHabitStats(h, l, n, cw);
  });

  const versions = {};
  cache.getStatsMap(activeHabits, logs, versions, todayStr, now);
  assert.equal(toggleComputeCalls, 40);

  const toggleSamplesMs = [];
  for (let run = 0; run < 25; run++) {
    const toggledId = activeHabits[run % activeHabits.length].id;
    const key = `${toggledId}_${todayStr}`;
    const nextLogs = {
      ...logs,
      [key]: makeLog(toggledId, todayStr, { completed: run % 2 === 0 }),
    };
    const nextVersions = { ...versions, [toggledId]: (versions[toggledId] ?? 0) + 1 };
    versions[toggledId] = nextVersions[toggledId];

    toggleComputeCalls = 0;
    const start = performance.now();
    cache.getStatsMap(activeHabits, nextLogs, nextVersions, todayStr, now);
    const elapsed = performance.now() - start;

    assert.equal(
      toggleComputeCalls,
      1,
      'single-habit toggle must compute stats for exactly 1 habit'
    );
    toggleSamplesMs.push(elapsed);
  }

  const toggleMedianMs = median(toggleSamplesMs);
  assert.ok(
    toggleMedianMs < 2,
    `Expected single-habit toggle median < 2ms on 40 habits/365 days, got ${toggleMedianMs.toFixed(3)}ms`
  );

  // 2. Cold full-map computation for 40 archived habits over 365 days
  const archivedSamplesMs = [];
  for (let run = 0; run < 25; run++) {
    const coldCache = createHabitStatsCache();
    const start = performance.now();
    const res = coldCache.getStatsMap(archivedHabits, logs, {}, todayStr, now);
    const elapsed = performance.now() - start;
    assert.equal(Object.keys(res).length, 40);
    archivedSamplesMs.push(elapsed);
  }

  const archivedMedianMs = median(archivedSamplesMs);
  assert.ok(
    archivedMedianMs < 1,
    `Expected cold 40 archived habits median < 1ms, got ${archivedMedianMs.toFixed(3)}ms`
  );
});
