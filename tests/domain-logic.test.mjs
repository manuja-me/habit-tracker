import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { format, subDays } from 'date-fns';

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
  getPlannerCutoffDateString,
  isPlannerNoteExpired,
} = await import('../src/lib/utils/date.ts');
const {
  isDaySuccessful,
  calculateHabitStats,
  generateHeatmapData,
  getWeeklyQuotaProgress,
  isWeeklyHabitSatisfiedForWeek,
} = await import('../src/lib/utils/streaks.ts');
const { calculateWeaningStatus } = await import('../src/lib/utils/tapering.ts');
const { calculateGamificationProfile, generateDailyQuests } =
  await import('../src/lib/utils/gamification.ts');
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
  assert.ok(profileCached.totalXp > 0);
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

function makeCompletedLog(habitId, dateStr) {
  return {
    id: `log-${habitId}-${dateStr}`,
    habit_id: habitId,
    date: dateStr,
    completed: true,
    value: 1,
    created_at: dateStr,
    updated_at: dateStr,
  };
}

test('Weekly quota: isHabitDueOnDate enables any day from start date onward', () => {
  const weeklyHabit = makeHabit({
    id: 'h-weekly-due',
    frequency: 'weekly',
    weekly_target: 3,
    created_at: '2026-12-09', // Wednesday
  });

  // Before creation date -> not due
  assert.equal(isHabitDueOnDate(weeklyHabit, '2026-12-08'), false);
  // Every day from creation onward (Wed..Sun, Mon, Tue) -> due
  for (const d of [
    '2026-12-09',
    '2026-12-10',
    '2026-12-11',
    '2026-12-12',
    '2026-12-13',
    '2026-12-14',
    '2026-12-15',
  ]) {
    assert.equal(isHabitDueOnDate(weeklyHabit, d), true, `expected weekly habit due on ${d}`);
  }
});

test('Weekly quota: flexible weekdays sustain ISO-week streak, mid-week gaps do not break streak, and hitting target early extends streak', () => {
  // Week 1: Mon 2026-12-07 .. Sun 2026-12-13
  // Week 2: Mon 2026-12-14 .. Sun 2026-12-20
  // Week 3 (in progress): Mon 2026-12-21 .. Sun 2026-12-27
  const workout = makeHabit({
    id: 'h-workout',
    title: 'Workout',
    frequency: 'weekly',
    weekly_target: 3,
    created_at: '2026-12-07',
  });

  const logs = {
    // Week 1: Tue, Thu, Sun (3/3)
    'h-workout_2026-12-08': makeCompletedLog('h-workout', '2026-12-08'),
    'h-workout_2026-12-10': makeCompletedLog('h-workout', '2026-12-10'),
    'h-workout_2026-12-13': makeCompletedLog('h-workout', '2026-12-13'),
    // Week 2: Mon, Wed, Sat (3/3)
    'h-workout_2026-12-14': makeCompletedLog('h-workout', '2026-12-14'),
    'h-workout_2026-12-16': makeCompletedLog('h-workout', '2026-12-16'),
    'h-workout_2026-12-19': makeCompletedLog('h-workout', '2026-12-19'),
    // Week 3 (in progress): Mon, Thu (2/3 so far, skipped Tue/Wed)
    'h-workout_2026-12-21': makeCompletedLog('h-workout', '2026-12-21'),
    'h-workout_2026-12-24': makeCompletedLog('h-workout', '2026-12-24'),
  };

  // On Friday 2026-12-25: 2/3 in current week does not break the 2-week streak
  const fridayNow = new Date('2026-12-25T12:00:00');
  const midWeekStats = calculateHabitStats(workout, logs, fridayNow);
  assert.equal(midWeekStats.currentStreak, 2);
  assert.equal(midWeekStats.longestStreak, 2);
  assert.equal(midWeekStats.totalCompletions, 8);

  const midWeekProgress = getWeeklyQuotaProgress(workout, logs, '2026-12-25', '2026-12-25');
  assert.equal(midWeekProgress.completed, 2);
  assert.equal(midWeekProgress.target, 3);
  assert.equal(midWeekProgress.isMet, false);

  // Completing 3rd workout on Saturday 2026-12-26 immediately counts toward currentStreak
  logs['h-workout_2026-12-26'] = makeCompletedLog('h-workout', '2026-12-26');
  const saturdayNow = new Date('2026-12-26T12:00:00');
  const metEarlyStats = calculateHabitStats(workout, logs, saturdayNow);
  assert.equal(metEarlyStats.currentStreak, 3);
  assert.equal(metEarlyStats.longestStreak, 3);
  assert.equal(metEarlyStats.totalCompletions, 9);

  const metProgress = getWeeklyQuotaProgress(workout, logs, '2026-12-26', '2026-12-26');
  assert.equal(metProgress.completed, 3);
  assert.equal(metProgress.isMet, true);
});

test('Weekly quota: missed completed week resets streak on Monday while preserving longest streak', () => {
  const workout = makeHabit({
    id: 'h-reset',
    title: 'Workout',
    frequency: 'weekly',
    weekly_target: 3,
    created_at: '2026-12-07',
  });

  const logs = {
    // Week 1 (Dec 7-13): 3/3 met
    'h-reset_2026-12-07': makeCompletedLog('h-reset', '2026-12-07'),
    'h-reset_2026-12-09': makeCompletedLog('h-reset', '2026-12-09'),
    'h-reset_2026-12-11': makeCompletedLog('h-reset', '2026-12-11'),
    // Week 2 (Dec 14-20): 3/3 met
    'h-reset_2026-12-15': makeCompletedLog('h-reset', '2026-12-15'),
    'h-reset_2026-12-17': makeCompletedLog('h-reset', '2026-12-17'),
    'h-reset_2026-12-20': makeCompletedLog('h-reset', '2026-12-20'),
    // Week 3 (Dec 21-27): only 2/3 completed
    'h-reset_2026-12-22': makeCompletedLog('h-reset', '2026-12-22'),
    'h-reset_2026-12-25': makeCompletedLog('h-reset', '2026-12-25'),
  };

  // Still Sunday 2026-12-27: week not over yet, streak remains 2
  const sundayStats = calculateHabitStats(workout, logs, new Date('2026-12-27T18:00:00'));
  assert.equal(sundayStats.currentStreak, 2);
  assert.equal(sundayStats.longestStreak, 2);

  // Monday 2026-12-28: Week 3 ended with 2/3 -> currentStreak resets to 0, longestStreak stays 2
  const mondayStats = calculateHabitStats(workout, logs, new Date('2026-12-28T09:00:00'));
  assert.equal(mondayStats.currentStreak, 0);
  assert.equal(mondayStats.longestStreak, 2);
  assert.equal(mondayStats.totalCompletions, 8);
});

test('Weekly quota: 30-day completion rate compares logged completions against expected weekly targets', () => {
  // 4 full weeks: Mon 2026-11-30 .. Sun 2026-12-27 (28 active days)
  const workout = makeHabit({
    id: 'h-rate',
    title: 'Strength',
    frequency: 'weekly',
    weekly_target: 3,
    created_at: '2026-11-30',
  });

  // 3 completions in each of the 4 weeks = 12 completions (expected = 12, not 28)
  const dates = [
    '2026-12-01',
    '2026-12-03',
    '2026-12-05',
    '2026-12-08',
    '2026-12-10',
    '2026-12-13',
    '2026-12-14',
    '2026-12-17',
    '2026-12-19',
    '2026-12-22',
    '2026-12-24',
    '2026-12-27',
  ];
  const logs = Object.fromEntries(dates.map((d) => [`h-rate_${d}`, makeCompletedLog('h-rate', d)]));

  const stats = calculateHabitStats(workout, logs, new Date('2026-12-27T12:00:00'));
  assert.equal(stats.completionRate30Days, 100);
  assert.equal(stats.currentStreak, 4);
  assert.equal(stats.longestStreak, 4);
});

test('Weekly quota: generateDailyQuests excludes satisfied weekly habits from blocking flawless execution', () => {
  const dailyHabit = makeHabit({
    id: 'h-daily',
    title: 'Read',
    frequency: 'daily',
    created_at: '2026-12-21',
  });
  const weeklyHabit = makeHabit({
    id: 'h-weekly',
    title: 'Gym',
    frequency: 'weekly',
    weekly_target: 3,
    created_at: '2026-12-21',
  });

  // Weekly habit already completed Mon, Tue, Wed (3/3). On Thu 2026-12-24, only daily habit is completed.
  const logs = {
    'h-weekly_2026-12-21': makeCompletedLog('h-weekly', '2026-12-21'),
    'h-weekly_2026-12-22': makeCompletedLog('h-weekly', '2026-12-22'),
    'h-weekly_2026-12-23': makeCompletedLog('h-weekly', '2026-12-23'),
    'h-daily_2026-12-24': makeCompletedLog('h-daily', '2026-12-24'),
  };

  assert.equal(isWeeklyHabitSatisfiedForWeek(weeklyHabit, '2026-12-24', logs, '2026-12-24'), true);

  const quests = generateDailyQuests([dailyHabit, weeklyHabit], logs, '2026-12-24');
  const flawless = quests.find((q) => q.id.endsWith('-flawless'));
  assert.ok(flawless, 'expected Flawless Execution quest');
  assert.equal(flawless.completed, true);
  assert.equal(flawless.currentProgress, 1);
  assert.equal(flawless.targetProgress, 1);

  // If weekly habit has only 2/3 so far, it should still be included in Flawless Execution
  const partialLogs = {
    'h-weekly_2026-12-21': makeCompletedLog('h-weekly', '2026-12-21'),
    'h-weekly_2026-12-22': makeCompletedLog('h-weekly', '2026-12-22'),
    'h-daily_2026-12-24': makeCompletedLog('h-daily', '2026-12-24'),
  };
  const partialQuests = generateDailyQuests([dailyHabit, weeklyHabit], partialLogs, '2026-12-24');
  const partialFlawless = partialQuests.find((q) => q.id.endsWith('-flawless'));
  assert.ok(partialFlawless);
  assert.equal(partialFlawless.completed, false);
  assert.equal(partialFlawless.currentProgress, 1);
  assert.equal(partialFlawless.targetProgress, 2);
});
