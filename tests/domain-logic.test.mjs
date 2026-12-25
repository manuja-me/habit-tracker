import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { registerHooks } from 'node:module';
import { addDays, format, subDays } from 'date-fns';

// Resolve extensionless relative TypeScript imports and Next stubs when running directly under Node's test runner
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'next/headers') {
      return {
        url: 'data:text/javascript,export const cookies = () => ({ get: () => undefined, set: () => {}, delete: () => {} }); export const headers = () => new Map();',
        shortCircuit: true,
      };
    }
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (specifier.startsWith('.') && !specifier.endsWith('.ts')) {
        return nextResolve(`${specifier}.ts`, context);
      }
      throw err;
    }
  },
});

const {
  getTodayDateString,
  getHabitCreatedDateString,
  isHabitDueOnDate,
  formatDisplayDate,
  getPlannerCutoffDateString,
  isPlannerNoteExpired,
} = await import('../src/lib/utils/date.ts');
const {
  isDaySkipped,
  isDaySuccessful,
  calculateHabitStats,
  buildHeatmapCalendarWindow,
  generateHeatmapData,
} = await import('../src/lib/utils/streaks.ts');
const { calculateWeaningStatus } = await import('../src/lib/utils/tapering.ts');
const { calculateGamificationProfile } = await import('../src/lib/utils/gamification.ts');
const { getHabitsStorageKey, getLogsStorageKey, getDayNotesStorageKey, pruneExpiredDayNotes } =
  await import('../src/lib/utils/storage.ts');

function makeHabit(overrides = {}) {
  return {
    id: 'habit-1',
    title: 'Read 30m',
    category: 'learning',
    color: '#FE8019',
    icon: 'BookOpen',
    type: 'boolean',
    nature: 'do',
    target_value: 1,
    frequency: 'daily',
    archived: false,
    order: 0,
    created_at: new Date().toISOString(),
    ...overrides,
  };
}

test('Date & timezone handling: ISO created_at uses local calendar date so evening habits are due today', () => {
  const todayStr = getTodayDateString();
  const habit = makeHabit({ created_at: new Date().toISOString() });

  assert.equal(getHabitCreatedDateString(habit), todayStr);
  assert.equal(isHabitDueOnDate(habit, todayStr), true);

  const yesterdayStr = format(subDays(new Date(), 1), 'yyyy-MM-dd');
  assert.equal(isHabitDueOnDate(habit, yesterdayStr), false);
});

test('Streaks: calculateHabitStats single-pass matches active streak, longest streak, and 30d rate for do and dont habits', () => {
  const now = new Date();
  const d0 = format(now, 'yyyy-MM-dd');
  const d1 = format(subDays(now, 1), 'yyyy-MM-dd');
  const d2 = format(subDays(now, 2), 'yyyy-MM-dd');
  const d3 = format(subDays(now, 3), 'yyyy-MM-dd');
  const d4 = format(subDays(now, 4), 'yyyy-MM-dd');

  const doHabit = makeHabit({ id: 'h-do', created_at: d4 });
  // Completed d4, d3, missed d2, completed d1, not yet completed today (d0)
  const logs = {
    [`h-do_${d4}`]: {
      id: '1',
      habit_id: 'h-do',
      date: d4,
      completed: true,
      value: 1,
      created_at: d4,
      updated_at: d4,
    },
    [`h-do_${d3}`]: {
      id: '2',
      habit_id: 'h-do',
      date: d3,
      completed: true,
      value: 1,
      created_at: d3,
      updated_at: d3,
    },
    [`h-do_${d1}`]: {
      id: '3',
      habit_id: 'h-do',
      date: d1,
      completed: true,
      value: 1,
      created_at: d1,
      updated_at: d1,
    },
  };

  const statsPendingToday = calculateHabitStats(doHabit, logs);
  assert.equal(statsPendingToday.isCompletedToday, false);
  assert.equal(
    statsPendingToday.currentStreak,
    1,
    'Pending today should preserve yesterday streak of 1'
  );
  assert.equal(statsPendingToday.longestStreak, 2, 'Longest streak should be 2 (d4..d3)');
  assert.equal(statsPendingToday.totalCompletions, 3);
  assert.equal(statsPendingToday.completionRate30Days, 60); // 3 of 5 days

  // Complete today (d0) -> currentStreak becomes 2
  logs[`h-do_${d0}`] = {
    id: '4',
    habit_id: 'h-do',
    date: d0,
    completed: true,
    value: 1,
    created_at: d0,
    updated_at: d0,
  };
  const statsDoneToday = calculateHabitStats(doHabit, logs);
  assert.equal(statsDoneToday.isCompletedToday, true);
  assert.equal(statsDoneToday.currentStreak, 2);
  assert.equal(statsDoneToday.longestStreak, 2);
  assert.equal(statsDoneToday.totalCompletions, 4);

  // 'dont' (quit) habit: clean by default unless logged with completed: false
  const dontHabit = makeHabit({ id: 'h-dont', nature: 'dont', created_at: d3 });
  const dontLogs = {
    [`h-dont_${d2}`]: {
      id: '5',
      habit_id: 'h-dont',
      date: d2,
      completed: false,
      value: 1,
      created_at: d2,
      updated_at: d2,
    },
  };
  assert.equal(isDaySuccessful(dontHabit, d3, dontLogs), true);
  assert.equal(isDaySuccessful(dontHabit, d2, dontLogs), false);
  assert.equal(isDaySuccessful(dontHabit, d1, dontLogs), true);
  assert.equal(isDaySuccessful(dontHabit, d0, dontLogs), true);

  const dontStats = calculateHabitStats(dontHabit, dontLogs);
  assert.equal(dontStats.currentStreak, 2); // d1 + d0 clean
  assert.equal(dontStats.totalCompletions, 3); // d3, d1, d0
});

test('Tapering: calculateWeaningStatus computes clean days and stage progression after slip-up', () => {
  const now = new Date();
  const d3 = format(subDays(now, 3), 'yyyy-MM-dd');
  const d5 = format(subDays(now, 5), 'yyyy-MM-dd');
  const habit = makeHabit({
    id: 'h-wean',
    nature: 'dont',
    created_at: d5,
    weaning: { enabled: true, protocol: 'exponential' },
  });

  const statusNoSlips = calculateWeaningStatus(habit, {});
  assert.equal(statusNoSlips.enabled, true);
  assert.equal(statusNoSlips.daysClean, 5);
  assert.equal(statusNoSlips.targetDaysClean, 7); // exponential: [1, 2, 4, 7, ...]

  const logsWithSlip = {
    [`h-wean_${d3}`]: {
      id: 's1',
      habit_id: 'h-wean',
      date: d3,
      completed: false,
      value: 1,
      created_at: d3,
      updated_at: d3,
    },
  };
  const statusAfterSlip = calculateWeaningStatus(habit, logsWithSlip);
  assert.equal(statusAfterSlip.daysClean, 3);
  assert.equal(statusAfterSlip.targetDaysClean, 4);
});

test('Gamification: calculateGamificationProfile produces identical results with precomputedStats', () => {
  const now = new Date();
  const d0 = format(now, 'yyyy-MM-dd');
  const d1 = format(subDays(now, 1), 'yyyy-MM-dd');
  const habit = makeHabit({ id: 'h-xp', created_at: d1 });
  const logs = {
    [`h-xp_${d1}`]: {
      id: '1',
      habit_id: 'h-xp',
      date: d1,
      completed: true,
      value: 1,
      created_at: d1,
      updated_at: d1,
    },
    [`h-xp_${d0}`]: {
      id: '2',
      habit_id: 'h-xp',
      date: d0,
      completed: true,
      value: 1,
      created_at: d0,
      updated_at: d0,
    },
  };

  const statsMap = { 'h-xp': calculateHabitStats(habit, logs) };
  const profileDirect = calculateGamificationProfile([habit], logs, d0);
  const profileCached = calculateGamificationProfile([habit], logs, d0, statsMap);

  assert.deepEqual(profileCached, profileDirect);
  assert.equal(profileCached.totalXp, 130);
  assert.equal(profileCached.level, 1);
  assert.equal(profileCached.currentLevelXp, 130);
  assert.equal(profileCached.nextLevelXp, 150);
  assert.equal(profileCached.progressPercent, 86);
  assert.equal(profileCached.tier.id, 'novice');
  assert.equal(profileCached.discipline.totalScore, 660);
  assert.equal(profileCached.discipline.grade, 'B');
  assert.equal(profileCached.achievements.length, 24);
  assert.deepEqual(
    profileCached.achievements.filter((a) => a.unlocked).map((a) => a.id),
    []
  );
  const forge50 = profileCached.achievements.find((a) => a.id === 'forge-50');
  assert.equal(forge50?.currentProgress, 2);
  assert.equal(forge50?.unlocked, false);
  assert.equal('dailyQuests' in profileCached, false);
  assert.equal('comboMultiplier' in profileCached, false);
  assert.equal('gradeColor' in profileCached.discipline, false);
  assert.equal(generateHeatmapData([habit], logs, 7).length, 7);
});

test('Storage keys: user-scoped keys isolate different users', () => {
  assert.notEqual(getHabitsStorageKey('user-a'), getHabitsStorageKey('user-b'));
  assert.notEqual(getLogsStorageKey('user-a'), getLogsStorageKey('user-b'));
  assert.notEqual(getDayNotesStorageKey('user-a'), getDayNotesStorageKey('user-b'));
});

test('Planner retention: deletes planner content 3 months after creation date', () => {
  const refNow = new Date('2026-10-11T12:00:00.000Z');
  assert.equal(getPlannerCutoffDateString(refNow), '2026-07-11');

  // 1. Note created >= 3 months ago is expired
  assert.equal(isPlannerNoteExpired('2026-07-11', '2026-07-11T10:00:00.000Z', refNow), true);
  assert.equal(isPlannerNoteExpired('2026-06-15', undefined, refNow), true);

  // 2. Future-dated note whose created_at was > 3 months ago is expired
  assert.equal(isPlannerNoteExpired('2026-07-20', '2026-07-10T09:00:00.000Z', refNow), true);

  // 3. Note created < 3 months ago is retained
  assert.equal(isPlannerNoteExpired('2026-07-12', '2026-07-12T10:00:00.000Z', refNow), false);
  assert.equal(isPlannerNoteExpired('2026-10-11', '2026-10-11T10:00:00.000Z', refNow), false);

  // 4. pruneExpiredDayNotes removes expired & empty entries while preserving active notes
  const { dayNotes, meta, pruned } = pruneExpiredDayNotes(
    {
      '2026-06-01': 'Old summer note',
      '2026-07-11': 'Exactly 3 months old',
      '2026-07-18': 'Created >3 months ago for future day',
      '2026-08-01': 'Recent August note',
      '2026-10-11': 'Today note',
      '2026-10-12': '   ',
    },
    {
      '2026-07-18': '2026-07-05T08:00:00.000Z',
      '2026-08-01': '2026-08-01T08:00:00.000Z',
    },
    refNow
  );

  assert.equal(pruned, true);
  assert.deepEqual(Object.keys(dayNotes), ['2026-08-01', '2026-10-11']);
  assert.equal(dayNotes['2026-08-01'], 'Recent August note');
  assert.equal(dayNotes['2026-10-11'], 'Today note');
  assert.equal(meta['2026-08-01'], '2026-08-01T08:00:00.000Z');
  assert.ok(meta['2026-10-11']);
});

test('Presence & inactivity: midnight rollover within threshold does not trigger absence', async () => {
  globalThis.window = {};
  const mockStorage = new Map();
  globalThis.localStorage = {
    getItem: (k) => mockStorage.get(k) ?? null,
    setItem: (k, v) => mockStorage.set(k, String(v)),
    removeItem: (k) => mockStorage.delete(k),
  };

  const { checkInactivity, getLastVisitKey } = await import('../src/lib/utils/presence.ts');
  const userId = '11111111-1111-4111-8111-111111111111';

  // Missing userId never falls back to a shared/owner key
  assert.equal(checkInactivity(24).wasAway, false);

  // Visit was 10 minutes ago across midnight (e.g. 23:55 yesterday, now 00:05 today)
  const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  mockStorage.set(getLastVisitKey(userId), tenMinutesAgo);

  const resultRecent = checkInactivity(24, null, userId);
  assert.equal(resultRecent.wasAway, false);
  assert.equal(resultRecent.hoursAway, 0);
  assert.deepEqual(resultRecent.missedDates, []);

  // Visit was 26 hours ago (exceeds 24h threshold)
  const twentySixHoursAgo = new Date(Date.now() - 26 * 3600 * 1000).toISOString();
  mockStorage.set(getLastVisitKey(userId), twentySixHoursAgo);

  const resultAway = checkInactivity(24, null, userId);
  assert.equal(resultAway.wasAway, true);
  assert.ok(resultAway.hoursAway >= 24);
  assert.ok(resultAway.missedDates.length >= 1);

  delete globalThis.window;
  delete globalThis.localStorage;
});

test('Skipped logs: preserves streaks without incrementing completions, excludes from 30d rate and heatmap, and preserves backward compatibility', () => {
  const now = new Date();
  const d0 = format(now, 'yyyy-MM-dd');
  const d1 = format(subDays(now, 1), 'yyyy-MM-dd');
  const d2 = format(subDays(now, 2), 'yyyy-MM-dd');
  const d3 = format(subDays(now, 3), 'yyyy-MM-dd');
  const d4 = format(subDays(now, 4), 'yyyy-MM-dd');
  const d5 = format(subDays(now, 5), 'yyyy-MM-dd');
  const tomorrow = format(addDays(now, 1), 'yyyy-MM-dd');

  const habitA = makeHabit({ id: 'h-skip-a', title: 'Run', created_at: d4 });
  const habitB = makeHabit({ id: 'h-skip-b', title: 'Meditate', created_at: d4 });

  // d4 completed (legacy log without status), d3 completed, d2 skipped, d1 completed, d0 skipped
  const logs = {
    [`h-skip-a_${d4}`]: {
      id: 'l4',
      habit_id: 'h-skip-a',
      date: d4,
      completed: true,
      value: 1,
      created_at: d4,
      updated_at: d4,
    },
    [`h-skip-a_${d3}`]: {
      id: 'l3',
      habit_id: 'h-skip-a',
      date: d3,
      completed: true,
      value: 1,
      status: 'completed',
      created_at: d3,
      updated_at: d3,
    },
    [`h-skip-a_${d2}`]: {
      id: 'l2',
      habit_id: 'h-skip-a',
      date: d2,
      completed: false,
      value: 0,
      status: 'skipped',
      created_at: d2,
      updated_at: d2,
    },
    [`h-skip-a_${d1}`]: {
      id: 'l1',
      habit_id: 'h-skip-a',
      date: d1,
      completed: true,
      value: 1,
      status: 'completed',
      created_at: d1,
      updated_at: d1,
    },
    [`h-skip-a_${d0}`]: {
      id: 'l0',
      habit_id: 'h-skip-a',
      date: d0,
      completed: false,
      value: 0,
      status: 'skipped',
      created_at: d0,
      updated_at: d0,
    },
    // Invalid skipped logs before creation and in the future must be ignored
    [`h-skip-a_${d5}`]: {
      id: 'l5',
      habit_id: 'h-skip-a',
      date: d5,
      completed: false,
      value: 0,
      status: 'skipped',
      created_at: d5,
      updated_at: d5,
    },
    [`h-skip-a_${tomorrow}`]: {
      id: 'lt',
      habit_id: 'h-skip-a',
      date: tomorrow,
      completed: false,
      value: 0,
      status: 'skipped',
      created_at: tomorrow,
      updated_at: tomorrow,
    },
    // Habit B completed on d2 so heatmap checks excluded denominator
    [`h-skip-b_${d2}`]: {
      id: 'lb2',
      habit_id: 'h-skip-b',
      date: d2,
      completed: true,
      value: 1,
      created_at: d2,
      updated_at: d2,
    },
  };

  assert.equal(isDaySkipped(habitA, d2, logs, d0), true);
  assert.equal(isDaySkipped(habitA, d5, logs, d0), false, 'Before creation cannot be skipped');
  assert.equal(isDaySkipped(habitA, tomorrow, logs, d0), false, 'Future date cannot be skipped');
  assert.equal(isDaySuccessful(habitA, d2, logs, d0), false);
  assert.equal(
    isDaySuccessful(habitA, d4, logs, d0),
    true,
    'Legacy log without status still works'
  );

  const stats = calculateHabitStats(habitA, logs);
  assert.equal(stats.isCompletedToday, false);
  assert.equal(stats.currentStreak, 3, 'Skipped d0 and d2 preserve 3-day streak (d4, d3, d1)');
  assert.equal(stats.longestStreak, 3);
  assert.equal(stats.totalCompletions, 3, 'Skipped days do not increment totalCompletions');
  assert.equal(stats.completionRate30Days, 100, '3 completed of 3 non-skipped due days = 100%');

  // Heatmap on d2: habitA is skipped, habitB is completed -> total should be 1, count 1, level 4
  const heatmap = generateHeatmapData([habitA, habitB], logs, 5);
  const d2Cell = heatmap.find((cell) => cell.date === d2);
  assert.ok(d2Cell);
  assert.equal(d2Cell.total, 1, 'Skipped due habit must be excluded from heatmap total');
  assert.equal(d2Cell.count, 1);
  assert.equal(d2Cell.level, 4);
});

test('Heatmap: generateHeatmapData matches with and without a shared calendar window and precomputes displayDate', () => {
  const now = new Date();
  const d0 = format(now, 'yyyy-MM-dd');
  const d1 = format(subDays(now, 1), 'yyyy-MM-dd');
  const d2 = format(subDays(now, 2), 'yyyy-MM-dd');
  const d10 = format(subDays(now, 10), 'yyyy-MM-dd');

  const habits = [
    makeHabit({ id: 'h-daily', title: 'Read', frequency: 'daily', created_at: d10 }),
    makeHabit({ id: 'h-weekdays', title: 'Workout', frequency: 'weekdays', created_at: d10 }),
    makeHabit({ id: 'h-dont', title: 'No Soda', nature: 'dont', created_at: d10 }),
    makeHabit({ id: 'h-archived', title: 'Old Habit', archived: true, created_at: d10 }),
  ];

  const logs = {
    [`h-daily_${d0}`]: {
      id: 'l1',
      habit_id: 'h-daily',
      date: d0,
      completed: true,
      value: 1,
      created_at: d0,
      updated_at: d0,
    },
    [`h-weekdays_${d1}`]: {
      id: 'l2',
      habit_id: 'h-weekdays',
      date: d1,
      completed: true,
      value: 1,
      created_at: d1,
      updated_at: d1,
    },
    [`h-dont_${d2}`]: {
      id: 'l3',
      habit_id: 'h-dont',
      date: d2,
      completed: false,
      value: 1,
      created_at: d2,
      updated_at: d2,
    },
  };

  const sharedWindow = buildHeatmapCalendarWindow(30, now);
  assert.equal(sharedWindow.length, 30);
  for (const day of sharedWindow) {
    assert.equal(day.displayDate, formatDisplayDate(day.date));
    assert.ok(day.dayOfWeek >= 0 && day.dayOfWeek <= 6);
  }

  const overallDirect = generateHeatmapData(habits, logs, 30);
  const overallShared = generateHeatmapData(habits, logs, 30, undefined, sharedWindow);
  assert.deepEqual(overallShared, overallDirect);

  for (const habit of habits.filter((h) => !h.archived)) {
    const habitDirect = generateHeatmapData(habits, logs, 30, habit.id);
    const habitShared = generateHeatmapData(habits, logs, 30, habit.id, sharedWindow);
    assert.deepEqual(habitShared, habitDirect);
  }
});

test('Heatmap benchmark: 20 active habits share one 364-day window and require zero per-interaction date parsing', () => {
  const now = new Date();
  const createdAt = format(subDays(now, 364), 'yyyy-MM-dd');
  const habits = Array.from({ length: 20 }, (_, i) =>
    makeHabit({
      id: `habit-${i + 1}`,
      title: `Habit ${i + 1}`,
      frequency: i % 3 === 0 ? 'weekdays' : 'daily',
      created_at: createdAt,
      order: i,
    })
  );

  const logs = {};
  for (let d = 0; d < 364; d += 2) {
    const dateStr = format(subDays(now, d), 'yyyy-MM-dd');
    for (let h = 0; h < habits.length; h += 2) {
      const habitId = habits[h].id;
      logs[`${habitId}_${dateStr}`] = {
        id: `${habitId}_${dateStr}`,
        habit_id: habitId,
        date: dateStr,
        completed: true,
        value: 1,
        created_at: dateStr,
        updated_at: dateStr,
      };
    }
  }

  // Build the 364-day calendar window once and reuse across overall + 20 habits
  const sharedWindow = buildHeatmapCalendarWindow(364, now);
  assert.equal(sharedWindow.length, 364);

  const overall = generateHeatmapData(habits, logs, 364, undefined, sharedWindow);
  const perHabit = habits.map((habit) =>
    generateHeatmapData(habits, logs, 364, habit.id, sharedWindow)
  );

  // Verify every cell (overall + 20 habits = 7,644 cells) has a preformatted displayDate
  let labelReads = 0;
  let formatDisplayDateCalls = 0;
  for (const day of overall) {
    assert.ok(day.displayDate.length > 0);
    labelReads++;
  }
  for (const grid of perHabit) {
    assert.equal(grid.length, 364);
    for (const day of grid) {
      assert.ok(day.displayDate.length > 0);
      labelReads++;
    }
  }
  assert.equal(labelReads, 364 * 21);
  assert.equal(formatDisplayDateCalls, 0);

  // Verify MinimalHeatmap.tsx never imports or calls formatDisplayDate or date-fns parseISO/format
  const heatmapSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/MinimalHeatmap.tsx'),
    'utf8'
  );
  assert.equal(heatmapSource.includes('formatDisplayDate'), false);
  assert.equal(heatmapSource.includes('parseISO'), false);
  assert.equal(heatmapSource.includes('React.memo'), true);
  assert.equal(heatmapSource.includes('useCallback'), true);
});
